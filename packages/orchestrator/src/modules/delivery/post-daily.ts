import {
  buildDailyPost,
  type ChatChannel,
  type ChatIds,
  type ChatProvider,
  type MessageRef,
  postsEachDaily,
  teamsForMember,
} from '@standcast/core';
import {
  claimDelivery,
  completeDelivery,
  type DeliveryKey,
  failDelivery,
  getDelivery,
  getInstallation,
  getMemberById,
  listDailies,
  operationalConfig,
} from '@standcast/db';
import type { WorkerDeps } from '../../deps';
import { resolveMemberTeams } from '../../teams';
import { isChannelLinked } from '../chat/chat';
import { chatUserIdsFor } from '../chat/chat-identity';
import { describeDeliveryError, spaceNotLinked } from './delivery-error';

type DailyPostEntry = Parameters<typeof buildDailyPost>[0];
type PostContext = { entry: DailyPostEntry; chatIds: ChatIds };

export const POST_DAILY_JOB = 'send-late-daily';

export type PostDailyJob = { installationId: number; memberId: string; date: string };

export async function postDaily(deps: WorkerDeps, job: PostDailyJob): Promise<void> {
  const installation = await getInstallation(deps.db, job.installationId);
  const config = operationalConfig(installation);
  if (!installation || !config) return;
  const member = await getMemberById(deps.db, job.memberId);
  if (!member) return;
  const found = (await listDailies(deps.db, job.installationId, job.date)).find(
    (d) => d.memberId === job.memberId,
  );
  if (!found) return;
  const teams = await resolveMemberTeams(deps, installation.id, installation.accountLogin, config);
  const chats = new Map<ChatProvider, ChatChannel | null>();
  const contexts = new Map<ChatProvider, PostContext>();
  const mentioned = [...(found.payload.blockers ?? []), ...(found.payload.support ?? [])].flatMap(
    (item) => item.mentions ?? [],
  );
  const postFor = async (provider: ChatProvider) => {
    if (!chats.has(provider)) chats.set(provider, await deps.chatFor(job.installationId, provider));
    let context = contexts.get(provider);
    if (!context) {
      const chatIds = await chatUserIdsFor(deps, job.installationId, config, provider, [
        member.login,
        ...mentioned,
      ]);
      const chatUserId = chatIds.get(member.login.toLowerCase());
      const entry = {
        login: member.login,
        ...(chatUserId ? { chatUserId } : {}),
        daily: found.payload,
      };
      context = { entry, chatIds };
      contexts.set(provider, context);
    }
    return { chat: chats.get(provider) ?? null, ...context };
  };

  for (const team of teamsForMember(member.login, teams)) {
    const digest = await getDelivery(deps.db, {
      installationId: job.installationId,
      teamName: team.name,
      date: job.date,
      kind: 'digest',
    });
    const posting = postsEachDaily(team);
    const digestSent = digest?.status === 'sent';
    const threadRef = digestSent ? digest.ref : null;
    if (!posting && !threadRef) continue;
    const late =
      !posting || (digestSent && found.firstSubmittedAt.getTime() > digest.updatedAt.getTime());
    const key: DeliveryKey = {
      installationId: job.installationId,
      teamName: team.name,
      date: job.date,
      kind: posting ? 'daily' : 'late_daily',
      subject: job.memberId,
    };
    const other = await getDelivery(deps.db, { ...key, kind: posting ? 'late_daily' : 'daily' });
    if (other?.status === 'sent') continue;
    const { chat, entry, chatIds } = await postFor(team.chat.provider);
    const claim = await claimDelivery(deps.db, key);
    if (claim.status !== 'claimed') continue;
    if (!chat) {
      await failDelivery(deps.db, key, claim.token, 'no_chat_connection');
      continue;
    }
    let ref: MessageRef | undefined;
    try {
      const channel = threadRef && !posting ? threadRef.channel : team.chat.channel;
      if (await isChannelLinked(deps, job.installationId, team.chat.provider, channel)) {
        const msg = buildDailyPost(entry, team, job.date, late, chatIds);
        ref =
          threadRef && !posting
            ? await chat.replyInThread(threadRef, msg)
            : await chat.postToChannel(channel, msg);
      }
    } catch (error) {
      await failDelivery(
        deps.db,
        key,
        claim.token,
        describeDeliveryError(error, team.chat.provider),
      );
      throw error;
    }
    if (!ref) {
      const reason = describeDeliveryError(spaceNotLinked(), team.chat.provider);
      await failDelivery(deps.db, key, claim.token, reason);
      continue;
    }
    await completeDelivery(deps.db, key, claim.token, ref);
  }
}
