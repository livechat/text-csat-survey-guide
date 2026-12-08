import type { Config } from "./config.ts";
import { postJson } from "./http.ts";

export type ChatInfo = { rated: boolean; customerId?: string; email?: string };

type ChatResponse = {
  thread?: { properties?: { rating?: { score?: number } } };
  users?: { id: string; type: string; email?: string }[];
};

// Ask for the thread that closed, not the latest one: the customer may already have started a new conversation.
export async function getChat(cfg: Config, chatId: string, threadId: string): Promise<ChatInfo> {
  const chat = (await postJson(`${cfg.textApiUrl}/agent/action/get_chat`, `Basic ${cfg.textToken}`, {
    chat_id: chatId,
    thread_id: threadId,
  })) as ChatResponse;
  const customer = chat.users?.find((u) => u.type === "customer");
  return {
    rated: typeof chat.thread?.properties?.rating?.score === "number",
    customerId: customer?.id,
    email: customer?.email?.trim().toLowerCase() || undefined,
  };
}

export type CsatProperties = { score: string; comment: string; chatId: string };

const wanted = [
  { key: "score", name: "CSAT score", type: "number" },
  { key: "comment", name: "CSAT comment", type: "text" },
  { key: "chatId", name: "CSAT chat ID", type: "string" },
] as const;

// The CDP addresses properties by definition ID, so look the three IDs up by name once at startup.
export async function resolveProperties(cfg: Config): Promise<CsatProperties> {
  const res = (await postJson(`${cfg.cdpUrl}/v1/get_customer_properties_definitions`, `Basic ${cfg.textToken}`, {})) as {
    properties?: { id: string; name: string; type: string }[];
  };
  const ids: Partial<CsatProperties> = {};
  for (const w of wanted) {
    const found = (res.properties ?? []).find((p) => p.name === w.name);
    if (!found) throw new Error(`create the "${w.name}" customer property (type ${w.type}) in Text first`);
    if (found.type !== w.type) throw new Error(`the "${w.name}" customer property must have type ${w.type}, not ${found.type}`);
    ids[w.key] = found.id;
  }
  return ids as CsatProperties;
}

export async function saveCsat(
  cfg: Config,
  props: CsatProperties,
  customerId: string,
  v: { score: number; comment: string | null; chatId: string },
): Promise<void> {
  await postJson(`${cfg.cdpUrl}/v1/set_customer_properties_values`, `Basic ${cfg.textToken}`, {
    customer_id: customerId,
    properties: { [props.score]: v.score, [props.comment]: v.comment, [props.chatId]: v.chatId },
  });
}
