import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SessionSpec } from "../session/session";
import type { AcpToolServerAddress } from "./acpToolServer";

/** The custom agent the first mate's seat runs as, inside the seat's own folder. */
export const ANTIGRAVITY_SEAT_AGENT = "infinitary-firstmate";

/**
 * Writes the first mate seat's isolated Antigravity agent and loopback MCP
 * server config into `home` (`--gemini-dir`), readable by this user alone.
 */
export async function writeSeatHome(
  home: string,
  spec: Pick<SessionSpec, "instructions" | "tools">,
  address: AcpToolServerAddress,
): Promise<string> {
  const agentDir = join(home, "config", "agents", ANTIGRAVITY_SEAT_AGENT);
  await mkdir(agentDir, { recursive: true, mode: 0o700 });
  await chmod(home, 0o700);
  // i18n-exempt: the program's agent file, read by the program
  const agent = `---\nname: ${ANTIGRAVITY_SEAT_AGENT}\ndescription: Infinitary's first mate.\nexcludeDefaultComponents: true\ninheritCustomizations: false\ninheritMcp: true\n---\n${spec.instructions.base}\n`;
  await writeFile(join(agentDir, "agent.md"), agent, { mode: 0o600 });
  const config = join(home, "config", "mcp_config.json");
  const server = {
    serverUrl: address.url,
    headers: Object.fromEntries(address.headers.map((header) => [header.name, header.value])),
    tools: Object.fromEntries(spec.tools.map((tool) => [tool.name, { eager: true }])),
  };
  await writeFile(
    config,
    `${JSON.stringify({ mcpServers: { [address.name]: server } }, null, 2)}\n`,
    { mode: 0o600 },
  );
  await chmod(config, 0o600);
  return home;
}
