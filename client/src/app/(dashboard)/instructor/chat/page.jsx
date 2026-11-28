"use client";

import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { ChevronLeft, PenSquare } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { useSession } from "next-auth/react";
import { useChat } from "@/_hooks/useChat";
import { ConversationList } from "@/_components/chat/ConversationList";
import { ChatWindow } from "@/_components/chat/ChatWindow";
import { apiErrorMessage } from "@/_lib/api/errors";
import NewMessageModal from "@/_components/chat/NewMessageModal";

export default function InstructorChatPage() {
  const { data: session } = useSession();
  const userId = session?.user?.id;

  const {
    conversations,
    activeConvId,
    setActiveConvId,
    activeConversation,
    messages,
    loading,
    sending,
    socketConnected,
    typingUsers,
    searchQuery,
    setSearchQuery,
    sendMessage,
    emitTyping,
    openConversationWith,
  } = useChat(userId);

  const [showList, setShowList] = useState(true);
  const [pickingContact, setPickingContact] = useState(false);

  /**
   * `?user=` opens the thread with that person, creating it if needed.
   *
   * "Message Student" sends the instructor here with the pupil's id rather
   * than a conversation id, and this is why: the hook below owns the
   * conversation list, so it has to be the thing that does the
   * find-or-create. A thread created elsewhere is one the list has never
   * heard of, and the composer then has no recipient to send to.
   */
  const requestedUserId = useSearchParams().get("user");

  useEffect(() => {
    if (!requestedUserId) return;
    let cancelled = false;

    openConversationWith({ userId: requestedUserId })
      .then(() => {
        if (!cancelled) setShowList(false);
      })
      .catch((error) => {
        if (!cancelled) {
          toast.error(apiErrorMessage(error, "Couldn't open that conversation"));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [requestedUserId, openConversationWith]);

  async function handleStartConversation(target) {
    await openConversationWith(target);
    setShowList(false);
  }

  function handleSelect(convId) {
    setActiveConvId(convId);
    setShowList(false);
  }

  function handleBack() {
    setShowList(true);
    setActiveConvId(null);
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="flex h-[calc(100dvh-9rem)] overflow-hidden rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)]"
    >
      <aside
        className={`w-full shrink-0 flex-col border-r border-[var(--border-color)] md:w-80 md:flex ${
          showList ? "flex" : "hidden"
        }`}
      >
        <header className="flex items-start justify-between gap-2 border-b border-[var(--border-color)] px-4 pb-3 pt-4">
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-[var(--text-primary)]">
              My Students
            </h1>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Replies and questions from your class
            </p>
          </div>
          {/*
            Starting a conversation. Every thread used to come from the seed,
            so on a real database there was no way to begin one at all.
          */}
          <button
            type="button"
            onClick={() => setPickingContact(true)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#10B981] px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-[#059669]"
          >
            <PenSquare className="h-3.5 w-3.5" strokeWidth={2.5} />
            New message
          </button>
        </header>
        <ConversationList
          conversations={conversations}
          activeConvId={activeConvId}
          onSelect={handleSelect}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          loading={loading}
          emptyMessage="No student conversations"
        />
      </aside>

      <section
        className={`flex-1 flex-col md:flex ${
          !showList ? "flex" : "hidden"
        }`}
      >
        {activeConvId ? (
          <>
            <div className="flex items-center gap-2 border-b border-[var(--border-color)] p-2 md:hidden">
              <button
                type="button"
                onClick={handleBack}
                aria-label="Back to conversations"
                className="grid h-8 w-8 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                Back
              </span>
            </div>
            <ChatWindow
              conversation={activeConversation}
              messages={messages}
              onSend={sendMessage}
              sending={sending}
              currentUserId={userId}
              typingUsers={typingUsers}
              socketConnected={socketConnected}
              emitTyping={emitTyping}
            />
          </>
        ) : (
          <ChatWindow
            conversation={null}
            messages={[]}
            onSend={() => {}}
            currentUserId={userId}
            socketConnected={socketConnected}
          />
        )}
      </section>

      <NewMessageModal
        isOpen={pickingContact}
        onClose={() => setPickingContact(false)}
        onPick={handleStartConversation}
      />
    </motion.div>
  );
}
