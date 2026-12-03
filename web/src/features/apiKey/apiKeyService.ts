import { type Session } from "next-auth";

import {
  prisma,
  type Prisma,
  type PrismaClient,
} from "@langfuse/shared/src/db";
import {
  afterCommit,
  invalidateCachedApiKeys,
  withTransaction,
} from "@langfuse/shared/src/server";
import {
  deleteApiKey,
  deleteApiKeys,
} from "@langfuse/shared/src/server/auth/apiKeys";

import {
  auditLog,
  type AuditLogActor,
} from "@/src/features/audit-logs/auditLog";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";

/** adminApiKeyId names the instance admin key in audit records */
const adminApiKeyId = "ADMIN_API_KEY";

/** apiKeyService revokes api keys on behalf of an authenticated caller */
export const apiKeyService = {
  /** revoke deletes the revoked api keys, audits each delete as the caller, and invalidates their cache entries once the deletes commit */
  async revoke(
    ctx: ServerContext,
    revoked: RevokedApiKeys,
  ): Promise<DeletedApiKey[]> {
    return withTransaction(ctx.prisma ?? prisma, async (tx) => {
      const apiKeys = await deleteRevokedApiKeys(tx, revoked);
      afterCommit(tx, () => invalidateRevokedApiKeys(apiKeys));
      for (const apiKey of apiKeys) {
        const orgId = apiKey.orgId ?? apiKey.project?.orgId;
        if (!orgId) continue;
        await auditLog(
          {
            ...auditActor(ctx, {
              orgId,
              projectId: apiKey.projectId ?? undefined,
            }),
            resourceType: "apiKey",
            resourceId: apiKey.id,
            action: "delete",
            before: apiKey,
            after: revocationReason(revoked),
          },
          tx,
        );
      }
      return apiKeys;
    });
  },
};

/** deleteRevokedApiKeys deletes the revoked keys; a key revoked by id is never an in-app agent key */
async function deleteRevokedApiKeys(
  tx: Prisma.TransactionClient,
  revoked: RevokedApiKeys,
): Promise<DeletedApiKey[]> {
  if ("apiKeyId" in revoked) {
    const { apiKeyId, ...owner } = revoked;
    const apiKey = await deleteApiKey(tx, {
      id: apiKeyId,
      isInAppAgentKey: false,
      ...owner,
    });
    if (!apiKey) return [];
    return [apiKey];
  }
  if ("memberUserId" in revoked) {
    return deleteApiKeys(tx, {
      userId: revoked.memberUserId,
      orgId: revoked.orgId,
    });
  }
  return deleteApiKeys(tx, revoked);
}

/** invalidateRevokedApiKeys marks the revoked keys' cache entries invalidated */
async function invalidateRevokedApiKeys(apiKeys: DeletedApiKey[]) {
  if (apiKeys.length === 0) return;
  await invalidateCachedApiKeys(
    apiKeys,
    `keys ${apiKeys.map(({ id }) => id).join(", ")}`,
  );
}

/** auditActor names the caller in the organization and project of one revoked key */
function auditActor(
  ctx: ServerContext,
  scope: { orgId: string; projectId?: string },
): AuditLogActor {
  if (!("principal" in ctx)) {
    return { session: { user: ctx.user, policies: ctx.policies, ...scope } };
  }
  const { principal } = ctx;
  if (principal.kind === "apiKey") {
    return { apiKeyId: principal.apiKeyId, ...scope };
  }
  if (principal.kind === "user") {
    return { userId: principal.userId, ...scope };
  }
  return { apiKeyId: adminApiKeyId, ...scope };
}

/** revocationReason is what a member's removal records on each of their revoked keys */
function revocationReason(revoked: RevokedApiKeys) {
  if (!("memberUserId" in revoked)) return undefined;
  return { reason: "user_unbound", userId: revoked.memberUserId };
}

/** RevokedApiKeys names one key, a deleted project's keys, or a removed user's keys in one or every organization */
type RevokedApiKeys =
  | { apiKeyId: string; projectId: string }
  | { apiKeyId: string; orgId: string }
  | { projectId: string }
  | { memberUserId: string; orgId?: string };

/** DeletedApiKey is the non-secret snapshot of a revoked key */
type DeletedApiKey = Awaited<ReturnType<typeof deleteApiKeys>>[number];

/** SessionContext is a signed-in user's session */
type SessionContext = { user: NonNullable<Session["user"]> } & Pick<
  Session,
  "policies"
>;

/** PrismaContext is the client or transaction the service writes through, the default client when unset */
type PrismaContext = { prisma?: Prisma.TransactionClient | PrismaClient };

/** ServerContext is the authenticated caller of the service */
type ServerContext = (SessionContext | AuthorizationContext) & PrismaContext;
