import { type NextApiRequest, type NextApiResponse } from "next";
import { prisma } from "@langfuse/shared/src/db";
import { invalidateCachedApiKeys, logger } from "@langfuse/shared/src/server";
import { z } from "zod";

import { apiKeyService } from "@/src/features/apiKey/apiKeyService";
import { adminContext } from "@/src/features/auth/policy/contextResolver";

export const validateQueryParams = (
  query: unknown,
): { organizationId: string; apiKeyId: string } | null => {
  const inputQuerySchema = z.object({
    organizationId: z.string(),
    apiKeyId: z.string(),
  });
  const validation = inputQuerySchema.safeParse(query);
  if (!validation.success) {
    return null;
  }
  return validation.data;
};

export async function handleDeleteApiKey(
  req: NextApiRequest,
  res: NextApiResponse,
  organizationId: string,
  apiKeyId: string,
) {
  const [deleted] = await apiKeyService.revoke(
    { ...adminContext(), prisma },
    { apiKeyId, orgId: organizationId },
  );

  if (!deleted) {
    return res.status(404).json({ error: "API key not found" });
  }

  await invalidateCachedApiKeys([deleted], `key ${deleted.id}`);

  logger.info(
    `Deleted API key ${apiKeyId} for organization ${organizationId} via admin API`,
  );

  return res.status(200).json({ success: true });
}
