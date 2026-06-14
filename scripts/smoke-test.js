#!/usr/bin/env node

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["./src/index.js"],
  env: {
    ...process.env,
    MYSQL_USER: process.env.MYSQL_USER || "smoke_test_user",
  },
});

const client = new Client({
  name: "local-mysql-smoke-test",
  version: "1.0.0",
});

try {
  await client.connect(transport);
  const result = await client.listTools();
  const toolNames = result.tools.map((tool) => tool.name).sort();

  console.log(`MCP server started. Tools: ${toolNames.join(", ")}`);
} finally {
  await client.close();
}
