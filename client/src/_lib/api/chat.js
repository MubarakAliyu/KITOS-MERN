import { apiClient } from "./client";

/**
 * Returns conversations for a viewer. Pass `userId` (e.g. "s1", "i1",
 * "p1", "admin1") so the backend projects the right participant for each
 * side of the conversation.
 */
export async function getConversations(userId) {
  const url = userId ? `/conversations?user_id=${userId}` : "/conversations";
  const { data } = await apiClient.get(url);
  return data;
}

export async function getMessages(conversationId) {
  const { data } = await apiClient.get(
    `/messages?conversation_id=${conversationId}`
  );
  return data;
}

export async function sendMessage(payload) {
  const { data } = await apiClient.post("/messages", payload);
  return data;
}

export async function markMessagesRead(conversationId) {
  const { data } = await apiClient.put("/messages/read", {
    conversation_id: conversationId,
  });
  return data;
}

/**
 * Opens a conversation, or finds the one that is already there.
 *
 * `POST /conversations`, idempotent by design: the API keys a thread on the
 * pair, so asking twice returns the same one and a double-clicked button
 * cannot open two. Pass `{ userId }` for a person, or `{ support: true }`
 * for the Kids In Tech support team — which lands on whichever administrator
 * the thread belongs to, so nobody has to know who is on duty.
 *
 * Chat threads used to exist only because the seed had made them. On a real
 * database nobody had seeded, every chat screen was empty and there was no
 * way to start one.
 */
export async function startConversation({ userId, support = false } = {}) {
  const { data } = await apiClient.post(
    "/conversations",
    support ? { support: true } : { user_id: userId }
  );
  return data;
}

/** Admin monitor — every conversation across every role. */
export async function getAllConversations() {
  const { data } = await apiClient.get("/admin/chat/all-conversations");
  return data;
}

/** Who the signed-in user is allowed to start a conversation with (PRD §10). */
export async function getChatContacts() {
  const { data } = await apiClient.get("/chat/contacts");
  return data;
}

/**
 * Reports a conversation for an administrator to review.
 *
 * Nothing is hidden or deleted — an admin can already read every thread — so
 * this flags one as needing attention and notifies them.
 */
export async function reportConversation(conversationId, reason) {
  const { data } = await apiClient.post("/chat/report", {
    conversation_id: conversationId,
    reason,
  });
  return data;
}
