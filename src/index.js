#!/usr/bin/env node

import mysql from "mysql2/promise";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const config = {
  host: process.env.MYSQL_HOST || "127.0.0.1",
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE,
  connectionLimit: Number(process.env.MYSQL_CONNECTION_LIMIT || 5),
  queryTimeoutMs: Number(process.env.MYSQL_QUERY_TIMEOUT_MS || 30000),
  maxRows: Number(process.env.MYSQL_MAX_ROWS || 200),
};

if (!config.user) {
  throw new Error("MYSQL_USER is required.");
}

const pool = mysql.createPool({
  host: config.host,
  port: config.port,
  user: config.user,
  password: config.password,
  database: config.database,
  waitForConnections: true,
  connectionLimit: config.connectionLimit,
  namedPlaceholders: true,
});

const server = new McpServer({
  name: "local-mysql",
  version: "1.0.0",
});

function ensureReadOnly(sql) {
  const withoutTrailingSemicolon = sql.trim().replace(/;\s*$/, "");
  const normalized = withoutTrailingSemicolon
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--.*$/gm, " ")
    .trim()
    .toLowerCase();

  if (!normalized) {
    throw new Error("SQL cannot be empty.");
  }

  if (normalized.includes(";")) {
    throw new Error("Only one SQL statement is allowed.");
  }

  const firstWord = normalized.match(/^[a-z]+/)?.[0];
  const allowed = new Set(["select", "show", "describe", "desc", "explain", "with"]);

  if (!allowed.has(firstWord)) {
    throw new Error("Only read-only queries are allowed.");
  }

  const blockedWords = [
    "alter",
    "create",
    "delete",
    "drop",
    "grant",
    "insert",
    "replace",
    "revoke",
    "set",
    "truncate",
    "update",
  ];

  const blockedPattern = new RegExp(`\\b(${blockedWords.join("|")})\\b`, "i");
  if (blockedPattern.test(normalized)) {
    throw new Error("Query contains a blocked keyword.");
  }

  return withoutTrailingSemicolon;
}

function asText(data) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

async function runQuery(sql, values = {}) {
  const [rows] = await pool.query({
    sql,
    values,
    timeout: config.queryTimeoutMs,
    rowsAsArray: false,
  });

  if (Array.isArray(rows)) {
    return rows.slice(0, config.maxRows);
  }

  return rows;
}

server.registerTool(
  "query",
  {
    title: "Run read-only SQL",
    description: "Run a single read-only MySQL query. SELECT, SHOW, DESCRIBE, DESC, EXPLAIN, and WITH are allowed.",
    inputSchema: {
      sql: z.string().min(1),
    },
  },
  async ({ sql }) => {
    const safeSql = ensureReadOnly(sql);
    const rows = await runQuery(safeSql);
    return asText(rows);
  },
);

server.registerTool(
  "list_databases",
  {
    title: "List databases",
    description: "List databases visible to the configured MySQL user.",
    inputSchema: {},
  },
  async () => {
    const rows = await runQuery("SHOW DATABASES");
    return asText(rows);
  },
);

server.registerTool(
  "list_tables",
  {
    title: "List tables",
    description: "List tables in the configured database or in the database argument.",
    inputSchema: {
      database: z.string().optional(),
    },
  },
  async ({ database }) => {
    if (database) {
      const rows = await runQuery("SHOW TABLES FROM ??", [database]);
      return asText(rows);
    }

    const rows = await runQuery("SHOW TABLES");
    return asText(rows);
  },
);

server.registerTool(
  "describe_table",
  {
    title: "Describe table",
    description: "Show column metadata for a table.",
    inputSchema: {
      table: z.string().min(1),
      database: z.string().optional(),
    },
  },
  async ({ table, database }) => {
    const tableName = database ? `${database}.${table}` : table;
    const rows = await runQuery("DESCRIBE ??", [tableName]);
    return asText(rows);
  },
);

process.on("SIGINT", async () => {
  await pool.end();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  await pool.end();
  process.exit(0);
});

const transport = new StdioServerTransport();
await server.connect(transport);
