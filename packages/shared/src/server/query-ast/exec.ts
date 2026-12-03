import { type Compilable } from "kysely";

import {
  // eslint-disable-next-line @repo/no-restricted-clickhouse-imports -- shared query-AST executor: compiles the AST, then runs it through queryClickhouse
  queryClickhouse,
  type ClickhouseQueryOpts,
} from "../repositories/clickhouse";
import { compileClickhouseQuery, type ClickhouseCompilable } from "./compile";
import { type WireRow } from "./wireRow";

/**
 * Compiles `query` for `projectId` and runs it through `queryClickhouse`.
 * The rows are `WireRow<typeof query>`, inferred from the builder that runs,
 * so a call site names no row type and can't type its rows from another
 * builder.
 *
 * `opts` are the `queryClickhouse` options except `query` and `params`, which
 * come from the compile.
 */
export async function queryClickhouseAst<
  Q extends ClickhouseCompilable & Compilable<unknown>,
>(
  query: Q,
  {
    projectId,
    ...opts
  }: Omit<ClickhouseQueryOpts, "query" | "params"> & { projectId: string },
): Promise<WireRow<Q>[]> {
  const { sql, params } = compileClickhouseQuery(query, projectId);
  return queryClickhouse<WireRow<Q>>({ ...opts, query: sql, params });
}
