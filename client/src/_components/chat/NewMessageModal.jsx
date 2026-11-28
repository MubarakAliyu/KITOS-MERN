"use client";

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Loader2, Search, X } from "lucide-react";
import { toast } from "sonner";
import { getChatContacts } from "@/_lib/api/chat";
import { apiErrorMessage } from "@/_lib/api/errors";

/**
 * Starting a conversation, from any role's chat screen.
 *
 * There was no way to start one at all. Every thread in the product existed
 * because the seed had made it, so on a real database — `SEED_MODE=minimal`,
 * which is what a new centre runs — the chat screens were permanently empty
 * and the buttons that should have opened a thread had nothing to open.
 *
 * The list comes from `GET /chat/contacts`, which applies the pair rules in
 * PRD §10 per person: an instructor sees the pupils they teach and those
 * pupils' parents, a parent sees their children's instructors, a pupil sees
 * their own instructors, and everyone but an administrator sees one
 * "Kids In Tech Support" entry instead of a list of staff. The server checks
 * the same rules again on the way in — this list is a convenience, not the
 * permission.
 */
const ROLE_LABELS = {
  admin: "Admin",
  instructor: "Instructor",
  parent: "Parent",
  student: "Pupil",
};

export default function NewMessageModal({ isOpen, onClose, onPick }) {
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [startingId, setStartingId] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    setQuery("");
    setStartingId(null);
    setLoading(true);

    getChatContacts()
      .then((rows) => {
        if (!cancelled) setContacts(Array.isArray(rows) ? rows : []);
      })
      .catch((error) => {
        if (cancelled) return;
        setContacts([]);
        toast.error(apiErrorMessage(error, "Couldn't load your contacts"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  async function handlePick(contact) {
    if (startingId) return;
    setStartingId(contact.id);
    try {
      // `support` is the one entry with no real user behind it: it resolves
      // to whichever administrator holds the thread.
      await onPick?.(
        contact.support ? { support: true } : { userId: contact.id }
      );
      onClose?.();
    } catch (error) {
      toast.error(apiErrorMessage(error, "Couldn't open that conversation"));
    } finally {
      setStartingId(null);
    }
  }

  const needle = query.trim().toLowerCase();
  const shown =
    needle === ""
      ? contacts
      : contacts.filter((c) => c.name.toLowerCase().includes(needle));

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-[100] grid place-items-stretch bg-black/60 p-0 backdrop-blur-sm sm:place-items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="New message"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.2 }}
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-md flex-col overflow-hidden bg-[var(--bg-card)] sm:h-auto sm:max-h-[80vh] sm:rounded-2xl sm:border sm:border-[var(--border-color)] sm:shadow-2xl"
          >
            <header className="flex items-start justify-between gap-3 border-b border-[var(--border-color)] px-5 py-4">
              <div>
                <h2 className="text-lg font-bold text-[var(--text-primary)]">
                  New message
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Who would you like to write to?
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="border-b border-[var(--border-color)] px-5 py-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by name"
                  aria-label="Search contacts"
                  className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] py-2.5 pl-9 pr-4 text-sm text-[var(--text-primary)] focus:border-[#10B981] focus:outline-none focus:ring-2 focus:ring-[#10B981]/20"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {loading ? (
                <div className="grid h-32 place-items-center">
                  <Loader2 className="h-6 w-6 animate-spin text-[#10B981]" />
                </div>
              ) : shown.length === 0 ? (
                <p className="px-2 py-8 text-center text-sm text-[var(--text-secondary)]">
                  {contacts.length === 0
                    ? "There is nobody you can message yet. Once you share a course with someone, they appear here."
                    : "Nobody matches that name."}
                </p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {shown.map((contact) => (
                    <li key={contact.id}>
                      <button
                        type="button"
                        data-testid="contact-option"
                        onClick={() => handlePick(contact)}
                        disabled={Boolean(startingId)}
                        className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-[var(--bg-secondary)] disabled:opacity-60"
                      >
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#10B981]/10 text-sm font-bold text-[#10B981]">
                          {contact.initial}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-[var(--text-primary)]">
                            {contact.name}
                          </span>
                          <span className="block text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-mono-ui">
                            {contact.support
                              ? "Support team"
                              : ROLE_LABELS[contact.role] ?? contact.role}
                          </span>
                        </span>
                        {startingId === contact.id && (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#10B981]" />
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
