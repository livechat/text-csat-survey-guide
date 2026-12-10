import type { Config } from "./config.ts";
import { postJson } from "./http.ts";

// What the survey needs to know about a conversation that ended.
export type EndedChat = { rated: boolean; customerId?: string; email?: string };

// Agent API get_chat. It asks for the thread that ended, not the latest one: the customer may
// already have started a new conversation in the same chat.
export async function getChat(config: Config, chatId: string, threadId: string): Promise<EndedChat> {
  const chat = await postJson<{
    thread?: { properties?: { rating?: { score?: number } } };
    users?: { id: string; type: string; email?: string }[];
  }>(`${config.textApiUrl}/agent/action/get_chat`, `Basic ${config.textToken}`, {
    chat_id: chatId,
    thread_id: threadId,
  });

  const customer = chat.users?.find((user) => user.type === "customer");
  return {
    // A rated conversation has a score: 1 for good, 0 for bad.
    rated: typeof chat.thread?.properties?.rating?.score === "number",
    customerId: customer?.id,
    email: customer?.email?.trim().toLowerCase(),
  };
}

// IDs of the three CSAT customer properties in the Text CDP.
export type CsatProperties = { score: string; comment: string; chatId: string };

// The CDP addresses customer properties by ID, so the service looks the IDs up by name when it
// starts, and stops with an error if a property is missing.
export async function findCsatProperties(config: Config): Promise<CsatProperties> {
  const { properties = [] } = await postJson<{ properties?: { id: string; name: string; type: string }[] }>(
    `${config.cdpUrl}/v1/get_customer_properties_definitions`,
    `Basic ${config.textToken}`,
    {},
  );

  function idOf(name: string, type: string): string {
    const property = properties.find((p) => p.name === name);
    if (!property) throw new Error(`create the "${name}" customer property (type ${type}) in Text first`);
    if (property.type !== type) throw new Error(`the "${name}" customer property must have type ${type}, not ${property.type}`);
    return property.id;
  }

  return {
    score: idOf("CSAT score", "number"),
    comment: idOf("CSAT comment", "text"),
    chatId: idOf("CSAT chat ID", "string"),
  };
}

// Saves the customer's answer. The properties belong to the customer, so a newer answer
// replaces the previous one.
export async function saveCsat(
  config: Config,
  properties: CsatProperties,
  customerId: string,
  answer: { score: number; comment: string | null; chatId: string },
): Promise<void> {
  await postJson(`${config.cdpUrl}/v1/set_customer_properties_values`, `Basic ${config.textToken}`, {
    customer_id: customerId,
    properties: {
      [properties.score]: answer.score,
      [properties.comment]: answer.comment,
      [properties.chatId]: answer.chatId,
    },
  });
}
