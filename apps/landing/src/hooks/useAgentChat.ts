"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { formatUnits } from "viem";
import { parseUserIntent } from "@/lib/agent/intent-parser";
import { splitPaymentInstructions, selectPaymentInstruction, type PendingPaymentInstructions } from "@/lib/agent/payment-instructions";
import { emailAddressQuestion } from "@/lib/agent/send-language";
import { isPaymentCancellation, isPaymentDiscussion, paymentPause } from "@/lib/agent/payment-language";
import { advanceConversation, checkpointDraft, recoverCheckedDraft, normalizeInformalSend, type Working } from "@/lib/agent/conversation";
import { insightTopic, marketBrief, type Market } from "@/lib/remittance-intelligence";
import { chartCaption, parseChart } from "@/lib/agent/token-chart";
import { pricePreference, parsePrice, priceAnswer, unavailablePrice, type PriceContext, type PriceResult } from "@/lib/agent/token-price";
import { askEarn } from "@/lib/agent/earn";
import { parsePaymentControlsIntent } from "@/lib/agent/payment-controls-language";
import { externalRecipientSaveCandidate } from "@/lib/agent/recipient-save";
import {
  formatDamianWalletSummary,
  isDamianBalanceQuestion,
  type DamianAccountBalance,
  type DamianChainBalances,
} from "@/lib/agent/balance-summary";
import {
  isPendingBridgeRecipientAnswer,
  isTransactionRetryRequest,
} from "@/lib/agent/follow-up";
import { TRANSACTION_DELAY_NOTICE_MS } from "@/lib/agent/execution-delay";
import { allocateEqualAmounts, assessBatchRisk } from "@/lib/agent/multi-send";
import { parseDamianHistoryQuery, historyPeriod as getHistoryPeriod, isSpendingQuestion, referencesPreviousRecipient, bindPreviousRecipient } from "@/lib/agent/history-query";
import {
  answerDamianProductQuestion,
  formatDamianRouteAnswer,
  isDamianRouteQuestion,
  type DamianBridgeDestination,
} from "@/lib/agent/capabilities";
import { buildLockedPreview, verifyPreviewIntegrity, isFreshDraft, previewExpiry } from "@/lib/agent/preview-lock";
import {
  composeDamianResponse,
  inferDamianResponseLength,
  redactDamianContentForPersistence,
  type DamianResponseLength,
} from "@/lib/agent/responses";
import type {
  AgentMessage,
  AgentPhase,
  ConversationSummary,
  TransactionPreview,
  TransactionDraft,
} from "@/lib/agent/types";
import { AGENT_NAME } from "@/lib/brand";
import { ApiError, apiFetch, getApiToken } from "@/lib/api";
import {
  reconcileTransactionApproval,
  upsertTransaction,
  type ApprovalTransferSnapshot,
  type TransactionRecord,
} from "@/lib/transaction-store";
import { humanizeTxFailure } from "@/lib/tx-errors";
import { detectPromptInjection } from "@/lib/agent/security";
import {
  BOUND_MAIN_WALLET,
  BOUND_SMART_WALLET,
  displayAccountWalletRecipient,
  resolveAccountWalletRecipient,
  type AccountWalletBindings,
  type AccountWalletPlaceholder,
} from "@/lib/agent/wallet-recipient";

function matchesSavedAddress(label: string, matches: Array<{ label: string; address: string }>) {
  const normalize = (value: string) => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  return matches.length === 1 && normalize(matches[0].label) === normalize(label) &&
    /^0x[a-f\d]{40}$/i.test(matches[0].address);
}

const ONBOARDING_GREETING =
  "Welcome to Coretta.\nConnect your wallet or sign in to begin.";

function decimalToMicro(value: string): bigint {
  const [whole, fraction = ""] = value.trim().split(".");
  return BigInt(`${whole || "0"}${fraction.padEnd(6, "0").slice(0, 6)}`);
}

function summarizeBatchAllocation(
  batch: TransactionPreview["batch"],
  asset: string,
  allocation?: TransactionPreview["allocation"],
): string {
  if (!batch?.length) return "";
  const amounts = batch.map((recipient) => recipient.amount);
  const unique = [...new Set(amounts)];
  if (allocation === "equal-output") {
    const range = unique.length === 1 ? unique[0] : `${unique[unique.length - 1]} to ${unique[0]}`;
    return `Allocation: even split across ${batch.length} wallets, ${range} ${asset} each`;
  }
  if (allocation === "random") {
    return `Allocation: varied locked amounts across ${batch.length} wallets`;
  }
  if (unique.length === 1) {
    return `Allocation: ${unique[0]} ${asset} each across ${batch.length} wallets`;
  }
  const micros = amounts.map(decimalToMicro);
  const minimum = amounts[micros.indexOf(micros.reduce((a, b) => (a < b ? a : b)))];
  const maximum = amounts[micros.indexOf(micros.reduce((a, b) => (a > b ? a : b)))];
  return `Allocation: custom amounts from ${minimum} to ${maximum} ${asset} per wallet`;
}

type PendingRecipientSave = {
  stage: "offer" | "label" | "confirm";
  address: string;
  label?: string;
  transferId?: string;
};

function msg(role: AgentMessage["role"], content: string): AgentMessage {
  return {
    id: `${role}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    role,
    content,
    timestamp: Date.now(),
    delivery: "sent",
  };
}

export function useAgentChat(greeting?: string) {
  const { address } = useAccount();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [memoryEnabled, setMemoryEnabled] = useState<boolean>(false);
  const [transactionHistoryEnabled, setTransactionHistoryEnabled] = useState(false);
  const [savedRecipientsEnabled, setSavedRecipientsEnabled] = useState(false);
  const [messages, setMessages] = useState<AgentMessage[]>([
    msg(
      "assistant",
      greeting ??
        `I'm ${AGENT_NAME}. Who would you like to pay?`,
    ),
  ]);
  const [phase, setPhase] = useState<AgentPhase>("idle");
  const [preview, setPreview] = useState<TransactionPreview | null>(null);
  const [txCards, setTxCards] = useState<TransactionRecord[]>([]);
  const txCardsRef = useRef<TransactionRecord[]>([]);
  const [executionsInFlight, setExecutionsInFlight] = useState(0);
  const [sessionVersion, setSessionVersion] = useState(0);
  const [pendingRecipientSave, setPendingRecipientSave] =
    useState<PendingRecipientSave | null>(null);
  const lockedRef = useRef<TransactionPreview | null>(null);
  const pendingDraftRef = useRef<{ draft: TransactionDraft; updated: number; token: string | null } | null>(null);
  const workingRef = useRef<Working | undefined>(undefined);
  const marketRef = useRef<{context: PriceContext; epoch:number; token:ReturnType<typeof getApiToken>} | null>(null);
  const paymentInstructionsRef = useRef<(PendingPaymentInstructions & { updated: number; token: string | null; epoch: number }) | null>(null);
  const lastFailedDraftRef = useRef<{ draft: TransactionDraft; updated: number; token: string | null } | null>(null);
  const suggestionRef = useRef<{ instruction: string; epoch: number; token: string; updated: number } | null>(null);
  const checkpointValid = useRef(true);
  const confirmingRef = useRef<string | null>(null);
  const lockedSessionRef = useRef<string | null>(null);
  const intentEpochRef = useRef(0);
  const conversationIdRef = useRef<string | null>(null);
  const conversationEpochRef = useRef(0);
  const conversationCreatePromiseRef = useRef<Promise<string> | null>(null);
  const executionDelayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const responseLengthRef = useRef<DamianResponseLength>("standard");
  const executionResponseLengthRef = useRef<DamianResponseLength>("standard");
  const initializedSessionTokenRef = useRef<string | null>(null);
  const observedIncomingRef = useRef(new Set<string>());
  const incomingRefreshRef = useRef(false);
  const approvalDecisionsRef = useRef(new Set<string>());

  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(() => {
      if (lockedRef.current !== preview || confirmingRef.current === preview.id) return;
      lockedRef.current = null;
      pendingDraftRef.current = null;
      setPreview(null);
      setPhase("idle");
      setMessages(current => [...current, msg("assistant", "That preview expired. Please request a fresh one before confirming.")]);
    }, Math.max(0, previewExpiry(preview) - Date.now()));
    return () => clearTimeout(timer);
  }, [preview]);

  const resetSession = useCallback(() => {
    paymentInstructionsRef.current = null;
    conversationEpochRef.current += 1;
    pendingDraftRef.current = null;
    workingRef.current = undefined;
    lastFailedDraftRef.current = null;
    intentEpochRef.current += 1;
    setMessages([msg("assistant", ONBOARDING_GREETING)]);
    setPhase("idle");
    setPreview(null);
    lockedRef.current = null;
    setTxCards([]);
    txCardsRef.current = [];
    setPendingRecipientSave(null);
    greetedRef.current = false;
    setConversationId(null);
    conversationIdRef.current = null;
    conversationCreatePromiseRef.current = null;
    setMemoryEnabled(false);
    setTransactionHistoryEnabled(false);
    setSavedRecipientsEnabled(false);
    setConversations([]);
    setHistoryOpen(false);
    setExecutionsInFlight(0);
    responseLengthRef.current = "standard";
    executionResponseLengthRef.current = "standard";
    initializedSessionTokenRef.current = null;
    observedIncomingRef.current.clear();
    incomingRefreshRef.current = false;
    approvalDecisionsRef.current.clear();
    if (executionDelayTimerRef.current) {
      clearTimeout(executionDelayTimerRef.current);
      executionDelayTimerRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      if (executionDelayTimerRef.current) clearTimeout(executionDelayTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    const onDisconnect = () => resetSession();
    const onRestore = (e: Event) => {
      // Reauthentication must not discard an existing conversation in this session.
      if (conversationIdRef.current || greetedRef.current) return;
      pendingDraftRef.current = null;
      lastFailedDraftRef.current = null;
      intentEpochRef.current += 1;
      const detail = (e as CustomEvent<{ message: string }>).detail;
      if (!detail?.message) return;
      setMessages([msg("assistant", detail.message)]);
      greetedRef.current = true;
      setPhase("idle");
      setPreview(null);
      lockedRef.current = null;
      setTxCards([]);
      txCardsRef.current = [];
    };
    window.addEventListener("coretta-wallet-disconnect", onDisconnect);
    window.addEventListener("coretta-session-restored", onRestore);
    return () => {
      window.removeEventListener("coretta-wallet-disconnect", onDisconnect);
      window.removeEventListener("coretta-session-restored", onRestore);
    };
  }, [resetSession]);

  useEffect(() => {
    const syncSession = () => {
      if (!getApiToken()) {
        resetSession();
        return;
      }
      setSessionVersion((version) => version + 1);
    };
    window.addEventListener("coretta-api-session-updated", syncSession);
    return () => window.removeEventListener("coretta-api-session-updated", syncSession);
  }, [resetSession]);

  const greetedRef = useRef(false);
  useEffect(() => {
    if (!greeting || greetedRef.current) return;
    greetedRef.current = true;
    setMessages((current) => current.some((message) => message.role === "user") ? current : [msg("assistant", greeting)]);
  }, [greeting]);

  const refreshMemoryPreferences = useCallback(async () => {
    const token = getApiToken();
    if (!token) {
      setMemoryEnabled(false);
      setTransactionHistoryEnabled(false);
      setSavedRecipientsEnabled(false);
      return null;
    }
    const boot = await apiFetch<{
      actorId: string;
      memoryEnabled: boolean;
      personalizationEnabled: boolean;
      transactionHistoryEnabled: boolean;
      savedRecipientsEnabled: boolean;
    }>("/v1/ai/bootstrap", { method: "GET" });
    setMemoryEnabled(boot.memoryEnabled);
    setTransactionHistoryEnabled(boot.transactionHistoryEnabled);
    setSavedRecipientsEnabled(boot.savedRecipientsEnabled);
    return boot;
  }, []);

  const refreshConversations = useCallback(async () => {
    if (!getApiToken()) {
      setConversations([]);
      return [] as ConversationSummary[];
    }
    const response = await apiFetch<{ conversations: ConversationSummary[] }>(
      "/v1/ai/conversations",
    );
    setConversations(response.conversations);
    return response.conversations;
  }, []);

  const ensureConversation = useCallback(async () => {
    if (conversationIdRef.current) return conversationIdRef.current;
    const token = getApiToken();
    const epoch = conversationEpochRef.current;
    if (!token) return null;
    if (!conversationCreatePromiseRef.current) {
      const creation = apiFetch<{ conversationId: string }>(
        "/v1/ai/conversations",
        { method: "POST", body: JSON.stringify({}) },
      )
        .then((result) => {
          if (getApiToken() !== token || conversationEpochRef.current !== epoch) throw new Error("Conversation changed while opening the chat.");
          conversationIdRef.current = result.conversationId;
          setConversationId(result.conversationId);
          return result.conversationId;
        })
        .finally(() => {
          if (conversationCreatePromiseRef.current === creation) conversationCreatePromiseRef.current = null;
        });
      conversationCreatePromiseRef.current = creation;
    }
    return conversationCreatePromiseRef.current;
  }, []);

  const loadConversation = useCallback(async (id: string) => {
    if (executionsInFlight > 0) return;
    paymentInstructionsRef.current = null;
    const epoch = ++conversationEpochRef.current;
    setPendingRecipientSave(null);
    lockedRef.current = null;
    setPreview(null);
    const token = getApiToken();
    pendingDraftRef.current = null;
    workingRef.current = undefined;
    lastFailedDraftRef.current = null;
    const openingIntent = ++intentEpochRef.current;
    const response = await apiFetch<{
      conversation: { id: string; title: string; status: "ACTIVE" | "ARCHIVED" };
      messages: Array<{
        id: string;
        role: AgentMessage["role"];
        content: string;
        createdAt: string;
      }>;
    }>(`/v1/ai/conversations/${id}/messages`);
    if (conversationEpochRef.current !== epoch || intentEpochRef.current !== openingIntent || getApiToken() !== token) return;
    if (response.conversation.status === "ARCHIVED") {
      await apiFetch(`/v1/ai/conversations/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "ACTIVE" }),
      });
      if (conversationEpochRef.current !== epoch || intentEpochRef.current !== openingIntent || getApiToken() !== token) return;
      setConversations((current) =>
        current.map((item) =>
          item.id === id ? { ...item, status: "ACTIVE" as const } : item,
        ),
      );
    }
    setConversationId(response.conversation.id);
    conversationIdRef.current = response.conversation.id;
    workingRef.current = memoryEnabled && response.conversation.status === "ACTIVE"
      ? recoverCheckedDraft(id, response.messages) : undefined;
    setMessages(
      response.messages.length
        ? response.messages.map((message) => ({
            id: `history_${message.id}`,
            serverId: message.id,
            role: message.role,
            content: message.content,
            timestamp: new Date(message.createdAt).getTime(),
            delivery: "sent",
          }))
        : [msg("assistant", greeting ?? `I'm ${AGENT_NAME}. Who would you like to pay?`)],
    );
    setPreview(null);
    lockedRef.current = null;
    setPhase("idle");
    setHistoryOpen(false);
  }, [greeting, executionsInFlight, memoryEnabled]);

  const startNewConversation = useCallback(async () => {
    if (executionsInFlight > 0) return;
    paymentInstructionsRef.current = null;
    conversationEpochRef.current += 1;
    pendingDraftRef.current = null;
    workingRef.current = undefined;
    lastFailedDraftRef.current = null;
    intentEpochRef.current += 1;
    setPendingRecipientSave(null);
    setConversationId(null);
    conversationIdRef.current = null;
    conversationCreatePromiseRef.current = null;
    setMessages([msg("assistant", greeting ?? `I'm ${AGENT_NAME}. Who would you like to pay?`)]);
    setPreview(null);
    lockedRef.current = null;
    setTxCards([]);
    txCardsRef.current = [];
    setPhase("idle");
    setHistoryOpen(false);
    await refreshConversations();
  }, [greeting, refreshConversations, executionsInFlight]);

  const archiveConversation = useCallback(async (id: string) => {
    await apiFetch(`/v1/ai/conversations/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "ARCHIVED" }),
    });
    const next = await refreshConversations();
    if (conversationId === id) {
      const replacement = next.find((item) => item.status === "ACTIVE" && item.id !== id);
      if (replacement) await loadConversation(replacement.id);
      else await startNewConversation();
    }
  }, [conversationId, loadConversation, refreshConversations, startNewConversation]);

  useEffect(() => {
    const token = getApiToken();
    if (!token) {
      setMemoryEnabled(false);
      setTransactionHistoryEnabled(false);
      setSavedRecipientsEnabled(false);
      return;
    }
    if (initializedSessionTokenRef.current === token) return;
    if (initializedSessionTokenRef.current) resetSession();
    initializedSessionTokenRef.current = token;
    (async () => {
    const openingEpoch = conversationEpochRef.current;
    const initialIntent = intentEpochRef.current;
      try {
        const session = await apiFetch<{
          memoryEnabled: boolean;
          transactionHistoryEnabled: boolean;
          savedRecipientsEnabled: boolean;
          conversations: ConversationSummary[];
          activeConversation?: { conversation: { id: string }; messages: Array<{
            id: string; role: AgentMessage["role"]; content: string; createdAt: string;
          }> } | null;
        }>("/v1/ai/session");
        if (getApiToken() !== token) return;
        setMemoryEnabled(session.memoryEnabled);
        setTransactionHistoryEnabled(session.transactionHistoryEnabled);
        setSavedRecipientsEnabled(session.savedRecipientsEnabled);
        setConversations(session.conversations);
        const active = session.activeConversation;
        if (session.memoryEnabled && active && !conversationIdRef.current && openingEpoch === conversationEpochRef.current &&
            initialIntent === intentEpochRef.current && active.messages.length) {
          conversationIdRef.current = active.conversation.id;
          setConversationId(active.conversation.id);
          workingRef.current = recoverCheckedDraft(active.conversation.id, active.messages);
          setMessages(active.messages.map(m => ({ id: "history_" + m.id, serverId: m.id, role: m.role,
            content: m.content, timestamp: Date.parse(m.createdAt), delivery: "sent" as const })));
        }
      } catch {
        initializedSessionTokenRef.current = null;
        setMemoryEnabled(false);
        setTransactionHistoryEnabled(false);
        setSavedRecipientsEnabled(false);
      }
    })();
  }, [greeting, sessionVersion, resetSession]);

  useEffect(() => {
    const refresh = () => {
      void refreshMemoryPreferences().catch(() => {
        setTransactionHistoryEnabled(false);
        setSavedRecipientsEnabled(false);
      });
    };
    window.addEventListener("coretta-damian-preferences-updated", refresh);
    return () => window.removeEventListener("coretta-damian-preferences-updated", refresh);
  }, [refreshMemoryPreferences]);

  const persistMessage = useCallback(
    async (role: "user" | "assistant" | "system", content: string, clientId: string) => {
      const token = getApiToken();
      if (!token) return undefined;
      try {
        const targetConversation = conversationIdRef.current ?? (await ensureConversation());
        if (!targetConversation || getApiToken() !== token) return undefined;
        const persistedContent = redactDamianContentForPersistence(content);
        const res = await apiFetch<{ messageId: string }>("/v1/ai/messages", {
          method: "POST",
          body: JSON.stringify({
            conversationId: targetConversation,
            role,
            content: persistedContent,
            contentSummary: persistedContent.slice(0, 280),
            clientMessageId: clientId,
          }),
        });
        return res.messageId;
      } catch {
        return undefined;
      }
    },
    [ensureConversation],
  );

  const refreshIncoming = useCallback(async () => {
    if (!getApiToken() || document.visibilityState !== "visible" || incomingRefreshRef.current) return;
    incomingRefreshRef.current = true;
    try {
      const [approvalResult, notificationResult] = await Promise.all([
        apiFetch<{ approvals: Array<ApprovalTransferSnapshot & { amount: string; asset: string; counterparty: string; expiresAt: string }> }>("/v1/approvals"),
        apiFetch<{ notifications: Array<{ id: string; type: string; title: string; body: string; read: boolean; transferId?: string; approvalId?: string }> }>("/v1/notifications"),
      ]);
      const incomingRequests = approvalResult.approvals.filter((approval) => approval.direction === "incoming" && approval.status === "PENDING");
      const received = notificationResult.notifications.filter(
        (notification) => notification.type === "TRANSFER_RECEIVED" && !notification.read,
      );
      const outgoingApprovals = approvalResult.approvals.filter(
        (approval) => approval.direction === "outgoing",
      );
      if (outgoingApprovals.length && txCardsRef.current.length) {
        const currentCards = txCardsRef.current;
        const nextCards = currentCards.map((card) =>
          outgoingApprovals.reduce(
            (current, approval) => reconcileTransactionApproval(current, approval),
            card,
          ),
        );
        if (nextCards.some((card, index) => card !== currentCards[index])) {
          txCardsRef.current = nextCards;
          setTxCards(nextCards);
          nextCards.forEach((card, index) => {
            if (card !== currentCards[index]) upsertTransaction(card);
          });
        }
      }
      const newMessages: AgentMessage[] = [];
      for (const approval of incomingRequests) {
        const key = `approval:${approval.id}`;
        if (observedIncomingRef.current.has(key)) continue;
        observedIncomingRef.current.add(key);
        newMessages.push({
          ...msg("assistant", `Incoming payment request from ${approval.counterparty}: ${approval.amount} ${approval.asset}. It expires ${new Date(approval.expiresAt).toLocaleString()}. Nothing is submitted on-chain unless you accept.`),
          kind: "approval_offer",
          approvalId: approval.id,
          approvalStatus: "pending",
        });
      }
      for (const notification of received) {
        const key = `notification:${notification.id}`;
        if (observedIncomingRef.current.has(key)) continue;
        observedIncomingRef.current.add(key);
        newMessages.push(msg("assistant", `${notification.title}: ${notification.body}`));
      }
      if (received.length) {
        void Promise.allSettled(
          received.map((notification) =>
            apiFetch(`/v1/notifications/${encodeURIComponent(notification.id)}/read`, {
              method: "PATCH",
            }),
          ),
        );
      }
      const senderStatusTypes = new Set([
        "TRANSFER_APPROVAL_ACCEPTED",
        "TRANSFER_SETTLED",
        "TRANSFER_APPROVAL_REJECTED",
        "TRANSFER_APPROVAL_EXPIRED",
        "TRANSFER_POLICY_DENIED",
        "TRANSFER_FAILED",
      ]);
      const terminalTransferIds = new Set(
        notificationResult.notifications
          .filter((notification) =>
            [
              "TRANSFER_SETTLED",
              "TRANSFER_APPROVAL_REJECTED",
              "TRANSFER_APPROVAL_EXPIRED",
              "TRANSFER_POLICY_DENIED",
              "TRANSFER_FAILED",
            ].includes(notification.type),
          )
          .map((notification) => notification.transferId)
          .filter((transferId): transferId is string => Boolean(transferId)),
      );
      for (const notification of notificationResult.notifications) {
        if (!senderStatusTypes.has(notification.type)) continue;
        if (
          notification.type === "TRANSFER_APPROVAL_ACCEPTED" &&
          notification.transferId &&
          terminalTransferIds.has(notification.transferId)
        ) {
          continue;
        }
        const matchesCurrentTransfer = txCardsRef.current.some(
          (card) =>
            (notification.transferId && card.transferId === notification.transferId) ||
            (notification.approvalId && card.approvalId === notification.approvalId),
        );
        if (!matchesCurrentTransfer) continue;
        const key = `sender-notification:${notification.id}`;
        if (observedIncomingRef.current.has(key)) continue;
        observedIncomingRef.current.add(key);
        newMessages.push(msg("assistant", `${notification.title}. ${notification.body}`));
      }
      if (newMessages.length) setMessages((current) => [...current, ...newMessages]);
    } catch {
      // The approvals panel remains the fallback when background refresh is unavailable.
    } finally {
      incomingRefreshRef.current = false;
    }
  }, []);

  useEffect(() => {
    void refreshIncoming();
    const timer = window.setInterval(() => void refreshIncoming(), 15_000);
    const onSession = () => void refreshIncoming();
    window.addEventListener("coretta-api-session-updated", onSession);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("coretta-api-session-updated", onSession);
    };
  }, [refreshIncoming, sessionVersion]);

  const decideIncomingApproval = useCallback(async (approvalId: string, decision: "accept" | "reject") => {
    if (decision === "reject" && !window.confirm("Reject this payment request? It will not be submitted on-chain.")) return;
    if (approvalDecisionsRef.current.has(approvalId)) return;
    approvalDecisionsRef.current.add(approvalId);
    try {
      await apiFetch(`/v1/approvals/${approvalId}/${decision}`, { method: "POST" });
      setMessages((current) => current.map((message) =>
        message.approvalId === approvalId
          ? { ...message, approvalStatus: decision === "accept" ? "accepted" : "rejected", content: `${message.content}\n\n${decision === "accept" ? "Accepted. Coretta is now submitting the approved payment." : "Rejected. Nothing was submitted on-chain."}` }
          : message,
      ));
      window.dispatchEvent(new Event("coretta-approvals-updated"));
    } catch (decisionError) {
      approvalDecisionsRef.current.delete(approvalId);
      const failure = msg("assistant", decisionError instanceof Error ? `I couldn't ${decision} that payment request: ${decisionError.message}` : `I couldn't ${decision} that payment request.`);
      setMessages((current) => [...current, failure]);
    }
  }, []);

  const submitUserMessage = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const requestEpoch = ++intentEpochRef.current;
    const sessionToken = getApiToken();
    const market = marketRef.current;
    marketRef.current = null;
    const epoch = conversationEpochRef.current;
    const suggestion = suggestionRef.current;
    suggestionRef.current = null;
    const wantsSuggestion = /^(?:please )?preview (?:that|it|the suggestion)[.!]*$/i.test(trimmed);
    const suggested = wantsSuggestion && suggestion?.epoch === epoch && suggestion.token === sessionToken &&
      isFreshDraft(suggestion.updated) ? suggestion.instruction : undefined;
    const prior = market && market.epoch === epoch && market.token === sessionToken ? market.context : undefined;
    const preference = pricePreference(trimmed, prior && Date.now()-prior.updated < 600000 ? prior : undefined);
    const turn = advanceConversation(trimmed, workingRef.current);
    const wasWorking = Boolean(workingRef.current);
    const retryRequested = isTransactionRetryRequest(trimmed);
    const cancelled = isPaymentCancellation(trimmed);
    const price = turn.question || turn.instruction || wantsSuggestion || retryRequested ||
      (cancelled && !prior?.suggested) ? null : parsePrice(preference.text, prior);
    if (!retryRequested) {
      lastFailedDraftRef.current = null;
    }
    if (pendingDraftRef.current && !isFreshDraft(pendingDraftRef.current.updated)) pendingDraftRef.current = null;
    if (paymentInstructionsRef.current && !isFreshDraft(paymentInstructionsRef.current.updated)) paymentInstructionsRef.current = null;
    const instructionList = paymentInstructionsRef.current;
    const instructionSelection = !instructionList && workingRef.current && /^\d+$/.test(trimmed) ? null : selectPaymentInstruction(trimmed,
      instructionList?.token === sessionToken && instructionList.epoch === conversationEpochRef.current ? instructionList : null);
    if (!workingRef.current) checkpointValid.current = true;
    const completedInstruction = suggested ?? turn.instruction;
    const requestIsCurrent = () => intentEpochRef.current === requestEpoch &&
      getApiToken() === sessionToken && conversationEpochRef.current === epoch;
    checkpointDraft(conversationIdRef.current);
    const declinesSpelling = Boolean(prior?.suggested && typeof price === "string" &&
      /^(?:no|nope)[.!?]*$/i.test(trimmed) && !wasWorking && !pendingDraftRef.current);
    if (!declinesSpelling && (cancelled || paymentPause(trimmed))) {
      pendingDraftRef.current = null;
      paymentInstructionsRef.current = null;
      workingRef.current = undefined;
    }
    const responseLength = inferDamianResponseLength(trimmed);
    responseLengthRef.current = responseLength;

    const userLocal = { ...msg("user", trimmed), delivery: "sending" as const };
    setMessages((m) => [...m, userLocal]);
    void persistMessage("user", trimmed, userLocal.id).then((serverId) => {
      if (requestIsCurrent()) {
        if (!serverId) checkpointValid.current = false;
        if (serverId && turn.state && !instructionSelection && checkpointValid.current)
          checkpointDraft(conversationIdRef.current, serverId);
      }
      setMessages((m) =>
        m.map((x) =>
          x.id === userLocal.id
            ? { ...x, serverId, delivery: serverId ? "sent" : "failed" }
            : x,
        ),
      );
    });
    setPhase("thinking");
    setPreview(null);
    if (executionsInFlight === 0) lockedRef.current = null;

    const blockedReply = detectPromptInjection(trimmed);
    if (blockedReply) {
      const response = msg("assistant", blockedReply);
      setMessages((messages) => [...messages, response]);
      void persistMessage("assistant", blockedReply, response.id);
      setPhase("idle");
      return;
    }

    if (!requestIsCurrent()) return;

    if (!price && instructionSelection && "message" in instructionSelection) {
      const response = msg("assistant", instructionSelection.message);
      setMessages((current) => [...current, response]);
      void persistMessage("assistant", response.content, response.id);
      setPhase("idle");
      return;
    }

    const answer = (content: string, marketChart?:AgentMessage['marketChart']) => {
      if (!requestIsCurrent()) return;
      const reply = msg("assistant", content);
      if (marketChart) reply.marketChart = marketChart;
      setMessages(current => [...current, reply]);
      void persistMessage("assistant", content, reply.id);
      setPhase("idle");
    };
    if (wantsSuggestion && !suggested) return answer("There’s no current suggestion to preview. Please state the payment details.");
    // A negative reply to a spelling suggestion isn't a payment cancellation.
    if (declinesSpelling && typeof price === "string") return answer(price);
    if (cancelled && (!pendingRecipientSave || !/^(?:no|nope|cancel|never mind)[.!]?$/i.test(trimmed))) {
      paymentInstructionsRef.current = null;
      pendingDraftRef.current = null;
      workingRef.current = undefined;
      lastFailedDraftRef.current = null;
      setPendingRecipientSave(null);
      return answer("I’ve cleared the unfinished draft. This won’t reverse any payment already submitted.");
    }
    const chart = preference.hideChart ? null : parseChart(trimmed);
    if (chart) {
      if (typeof chart === "string") return answer(chart);
      marketRef.current = {context:{token:chart.token,updated:Date.now()},epoch,token:sessionToken};
      return answer(chartCaption(chart));
    }
    if (price) {
      if (typeof price === "string") {
        if (prior?.choices && /^(?:Which one\?|Which CoinGecko ID|Choose one|More than one)/.test(price)) marketRef.current = market;
        return answer(price);
      }
      try {
        const result = await apiFetch<PriceResult>("/v1/market/price", {
          method:"POST", auth:false, body:JSON.stringify(price), signal:AbortSignal.timeout(18000),
        });
        if (!requestIsCurrent() || epoch !== conversationEpochRef.current) return;
        const reply = priceAnswer(price,result);
        const hideChart = preference.hideChart || Boolean(prior?.choices && prior.hideChart && price.id);
        if (reply.context) marketRef.current = {context:{...reply.context,hideChart},epoch,token:sessionToken};
        return answer(reply.text, !hideChart && reply.context?.id ? {token: price.token.length > 48 ? reply.context.id : price.token,days:1,id:reply.context.id} : undefined);
      } catch (error) {
        if (error instanceof ApiError && error.status === 429) {
          return answer("CoinGecko price checks are temporarily limited. Please ask again in a minute.");
        }
        return answer(unavailablePrice);
      }
    }
    if (!instructionSelection) workingRef.current = turn.state;
    if (turn.state?.clarification && !instructionSelection) {
      pendingDraftRef.current = null;
      paymentInstructionsRef.current = null;
    }
    if (turn.question && !instructionSelection) {
      setPendingRecipientSave(null);
      pendingDraftRef.current = null;
      lastFailedDraftRef.current = null;
      paymentInstructionsRef.current = null;
      return answer(turn.question);
    }
    const topic = insightTopic(trimmed);
    if (topic === "market") {
      try { return answer(marketBrief(await apiFetch<Market>("/v1/market/solana", { auth: false }), Date.now(), trimmed)); }
      catch { return answer("I couldn't check the current market. Open Coretta Markets from Dashboard and refresh."); }
    }
    if (topic === "earn") {
      return answer((await askEarn(trimmed)).text);
    }

    const controlsIntent = parsePaymentControlsIntent(trimmed);
    if (controlsIntent) {
      let content: string;
      try {
        if (!sessionToken) throw new Error("Sign in to use Coretta Guard and Smart Arrival.");
        const options = { auth: false, headers: { Authorization: `Bearer ${sessionToken}` } };
        if (controlsIntent.kind === "guard") {
          const policy = await apiFetch<{ frozen: boolean; dailyUsdcMicro: string; dailyEurcMicro: string; perPaymentMicro: string; dailyPaymentCount: number; trustedOnly: boolean }>("/v1/guard", options);
          content = `Coretta Guard\nPayments: ${policy.frozen ? "paused" : "enabled"}\nPer-payment limit: ${formatUnits(BigInt(policy.perPaymentMicro), 6)} tokens\nDaily USDC limit: ${formatUnits(BigInt(policy.dailyUsdcMicro), 6)}\nDaily EURC limit: ${formatUnits(BigInt(policy.dailyEurcMicro), 6)}\nPayments per day: ${policy.dailyPaymentCount}\nRecipients: ${policy.trustedOnly ? "your wallets and approved destinations only" : "subject to recipient safety checks"}\n\nThese are saved limits, not remaining allowances. Open Settings > Payments > Coretta Guard to change them. No settings were changed.`;
        } else if (controlsIntent.kind === "create-request") {
          const receive = await apiFetch<{ profile: { enabled: boolean; asset: string } | null }>("/v1/receive/profile", options);
          if (!receive.profile?.enabled || receive.profile.asset !== controlsIntent.asset) throw new Error(`Save an enabled Smart Arrival profile for ${controlsIntent.asset} in Settings > Payments first.`);
          if (!requestIsCurrent()) return;
          const created = await apiFetch<{ token: string }>("/v1/payment-requests", { ...options, method: "POST", body: JSON.stringify({ amount: controlsIntent.amount, asset: controlsIntent.asset }) });
          content = `Your request is for the recipient to receive exactly ${controlsIntent.amount} ${controlsIntent.asset}. Share this link with the intended sender: ${window.location.origin}/app#request=${created.token}\n\nIt expires after 24 hours. The sender separately reviews any preparation, fees, and the final payment. Creating a request doesn't move funds.`;
        } else {
          content = "Open Smart Arrival to review this request. Any preparation and the exact final payment need separate confirmations. Nothing has been paid.";
          if (requestIsCurrent()) window.location.hash = `request=${controlsIntent.token}`;
        }
      } catch (error) { content = error instanceof Error ? error.message : "I couldn't verify those payment settings. No successful action has been confirmed."; }
      if (!requestIsCurrent()) return;
      const reply = msg("assistant", content);
      setMessages((current) => [...current, reply]); void persistMessage("assistant", content, reply.id); setPhase("idle");
      return;
    }

    const affirmative = /^(?:yes|yeah|yep|sure|okay|ok|confirm|save it)[.!]?$/i.test(trimmed);
    const negative = /^(?:no|nope|cancel|never mind|don't save it)[.!]?$/i.test(trimmed);

    const startsPayment = Boolean(completedInstruction || instructionSelection ||
      /^(?:send|transfer|pay|swap|bridge|move|convert|exchange|split|remit|forward)\b/i.test(normalizeInformalSend(trimmed)));
    if (startsPayment) setPendingRecipientSave(null);
    if (pendingRecipientSave && !startsPayment) {
      if (negative) {
        setPendingRecipientSave(null);
        const content = "Okay, I won't save that address.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }

      if (pendingRecipientSave.stage === "offer") {
        const inlineLabel = /(?:save|remember)(?: it| that address)?(?: as)?\s+(.+?)[.!]?$/i.exec(
          trimmed,
        )?.[1]?.trim();
        if (affirmative && !inlineLabel) {
          setPendingRecipientSave({ ...pendingRecipientSave, stage: "label" });
          const content = "What should I call it?";
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
          setPhase("idle");
          return;
        }
        if (inlineLabel) {
          setPendingRecipientSave({
            ...pendingRecipientSave,
            stage: "confirm",
            label: inlineLabel.slice(0, 80),
          });
          const content = `Save ${pendingRecipientSave.address} as ${inlineLabel.slice(0, 80)} on Arc Testnet? This label doesn't verify who controls the wallet. Reply yes to confirm.`;
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
          setPhase("idle");
          return;
        }
      }

      if (pendingRecipientSave.stage === "label" && !affirmative) {
        const label = trimmed.slice(0, 80);
        setPendingRecipientSave({ ...pendingRecipientSave, stage: "confirm", label });
        const content = `Save ${pendingRecipientSave.address} as ${label} on Arc Testnet? This label doesn't verify who controls the wallet. Reply yes to confirm.`;
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }

      if (pendingRecipientSave.stage === "confirm") {
        if (!affirmative) {
          const content = "Reply yes to save it, or cancel to leave it unchanged.";
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
          setPhase("idle");
          return;
        }
        if (!savedRecipientsEnabled || !pendingRecipientSave.label) {
          setPendingRecipientSave(null);
          const content =
            "Saved recipients are off. Enable Saved recipients in Settings, then try again.";
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
          setPhase("idle");
          return;
        }
        try {
          await apiFetch("/v1/ai/saved-recipients", {
            method: "POST",
            body: JSON.stringify({
              label: pendingRecipientSave.label,
              address: pendingRecipientSave.address,
              network: "arc-testnet",
              createdFromTransferId: pendingRecipientSave.transferId ?? null,
              confirmed: true,
            }),
          });
          const content = `Saved as ${pendingRecipientSave.label}. I'll still show the full address before any transfer.`;
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
          setPendingRecipientSave(null);
          window.dispatchEvent(new Event("coretta-damian-recipients-updated"));
        } catch {
          const content = "I couldn't save that address. Check the label and address, then try again.";
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
        }
        setPhase("idle");
        return;
      }
    }

    const directSave = /\b(?:remember|save)\s+(0x[a-fA-F0-9]{40})\s+as\s+(.+?)[.!]?$/i.exec(
      trimmed,
    );
    if (directSave) {
      if (!savedRecipientsEnabled) {
        const content =
          "Saved recipients are off. Enable Saved recipients in Settings before asking me to remember an address.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
      const label = directSave[2].trim().slice(0, 80);
      setPendingRecipientSave({
        stage: "confirm",
        address: directSave[1],
        label,
      });
      const content = `Save ${directSave[1]} as ${label} on Arc Testnet? This label doesn't verify who controls the wallet. Reply yes to confirm.`;
      const a = msg("assistant", content);
      setMessages((m) => [...m, a]);
      void persistMessage("assistant", content, a.id);
      setPhase("idle");
      return;
    }

    const emailQuestions = emailAddressQuestion(trimmed);
    if (emailQuestions) {
      const lines: string[] = [];
      if (emailQuestions.length > 20) lines.push("Look up at most 20 email recipients at a time.");
      else for (const email of emailQuestions) {
        try {
          const result = await apiFetch<{ status: string; address?: string; message?: string }>("/v1/recipients/email/lookup", {
            method: "POST", body: JSON.stringify({ email }),
          });
          lines.push(result.status === "ready" && result.address
            ? `${email}: ${result.address}\nVerified Coretta email association and active smart wallet. Confirm the receiving network before sending.`
            : `${email}: ${result.message ?? "No verified smart wallet association is available."}`);
        } catch {
          lines.push(`${email}: I couldn't complete the Coretta lookup. This doesn't establish whether a wallet exists. Sign in if needed and retry.`);
        }
      }
      if (!requestIsCurrent()) return;
      const a = msg("assistant", lines.join("\n\n"));
      setMessages((m) => [...m, a]);
      void persistMessage("assistant", a.content, a.id);
      setPhase("idle");
      return;
    }

    const savedRecipientQuestion =
      /^(?:what(?:'s| is| was)|show me|find)\s+(.+?(?:wallet|address))[?.!]*$/i.exec(trimmed);
    if (
      savedRecipientQuestion &&
      !/^(?:my|coretta|smart|account|sca)\b/i.test(savedRecipientQuestion[1].trim())
    ) {
      if (!savedRecipientsEnabled) {
        const content =
          "Saved recipients are off, so I can't look up that address. Enable Saved recipients in Settings.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
      try {
        const resolution = await apiFetch<{
          status: "resolved" | "ambiguous" | "not_found";
          matches: Array<{ label: string; address: string; network: string }>;
        }>("/v1/ai/saved-recipients/resolve", {
          method: "POST",
          body: JSON.stringify({
            label: savedRecipientQuestion[1].trim().replace(/(?:['’]s)?\s+(?:wallet|address)$/i, ""),
            network: "arc-testnet",
          }),
        });
        let content: string;
        if (resolution.status === "not_found" || resolution.matches.length === 0) {
          content = "I couldn't find a saved recipient matching that description.";
        } else if (resolution.status === "ambiguous") {
          content = `I found more than one match:\n\n${resolution.matches
            .map((recipient, index) => `${index + 1}. ${recipient.label}, ${recipient.address}`)
            .join("\n")}\n\nWhich address do you mean?`;
        } else {
          const recipient = resolution.matches[0];
          content = `${recipient.label} is saved at ${recipient.address} on Arc Testnet. This label doesn't verify wallet ownership.`;
        }
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      } catch {
        const content = "I couldn't look up that saved recipient right now.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
    }

    let productAnswer: string | null = null;
    if (isDamianRouteQuestion(trimmed)) {
      try {
        const registry = await apiFetch<{
          sourceChain: string;
          sources: DamianBridgeDestination[];
          token: "USDC";
          destinations: DamianBridgeDestination[];
        }>("/v1/bridge/chains");
        productAnswer = formatDamianRouteAnswer(registry.destinations, registry.sources);
      } catch {
        productAnswer = answerDamianProductQuestion(trimmed);
      }
    } else {
      productAnswer = answerDamianProductQuestion(trimmed);
    }
    if (productAnswer) {
      const answer = msg("assistant", productAnswer);
      setMessages((current) => [...current, answer]);
      void persistMessage("assistant", productAnswer, answer.id);
      setPhase("idle");
      return;
    }

    const asksForWalletAddress =
      /\b(smart\s*wallet(\s*address)?|my\s+(?:wallet\s*)?address|my\s+smart\s+wallet|sca\s*address|account\s*address)\b/i.test(
        trimmed,
      ) ||
      /\bwhat('?s| is)\s+my\s+(smart\s+)?wallet\b/i.test(trimmed) ||
      /\bshow\s+(me\s+)?(my\s+)?(smart\s+)?wallet\s*address\b/i.test(trimmed);

    const asksForBalance = isDamianBalanceQuestion(trimmed);
    const addressOnly = asksForWalletAddress && !asksForBalance;
    const asksForBalanceOrWallet = asksForWalletAddress || asksForBalance;

    const activePendingDraft =
      pendingDraftRef.current?.token === sessionToken
        ? pendingDraftRef.current.draft
        : null;
    const answersPendingBridgeRecipient = isPendingBridgeRecipientAnswer(
      trimmed,
      activePendingDraft,
    );

    if (asksForBalanceOrWallet && !answersPendingBridgeRecipient) {
      try {
        const token = getApiToken();
        if (token) {
          const [me, chainBalances] = await Promise.all([
            apiFetch<DamianAccountBalance>("/v1/me"),
            addressOnly ? Promise.resolve(null) : apiFetch<DamianChainBalances>("/v1/balances/chains").catch(() => null),
          ]);
          if (!requestIsCurrent()) return;
          const smartAddr = me.walletAddress?.trim() || null;

          // Address-only asks: return the full smart wallet address, never truncated.
          if (addressOnly) {
            const lines = smartAddr
              ? [
                  "Your Coretta smart wallet address:",
                  "",
                  smartAddr,
                  "",
                  "This is the full on-chain address created for your account. Copy it carefully, and do not share your seed phrase or private key.",
                ]
              : [
                  "Your smart wallet is not provisioned yet.",
                  "Activate Smart Wallet in the app after connecting and verifying ownership, then ask again.",
                ];
            const a = msg("assistant", lines.join("\n"));
            setMessages((m) => [...m, a]);
            void persistMessage("assistant", a.content, a.id);
            setPhase("idle");
            return;
          }

          const a = msg("assistant", formatDamianWalletSummary(me, chainBalances));
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", a.content, a.id);
          setPhase("idle");
          return;
        }
        if (address) {
          // No API session: can only report the connected EOA in full.
          if (addressOnly) {
            const lines = [
              "Connected wallet address (EOA):",
              "",
              address,
              "",
              "Your Coretta smart wallet is created after you sign in / activate it. Connect and complete ownership verification to see the full smart wallet address.",
            ];
            const a = msg("assistant", lines.join("\n"));
            setMessages((m) => [...m, a]);
            setPhase("idle");
            return;
          }

          const { createPublicClient, http, formatUnits } = await import("viem");
          const { readContract } = await import("viem/actions");
          const { arcTestnet, USDC_ADDRESS, EURC_ADDRESS } = await import("@/lib/chains");
          const client = createPublicClient({ chain: arcTestnet, transport: http() });
          const [usdcRaw, eurcRaw] = await Promise.all([
            readContract(client, {
              address: USDC_ADDRESS,
              abi: [{ name: "balanceOf", type: "function", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }], stateMutability: "view" }],
              functionName: "balanceOf",
              args: [address],
            }),
            readContract(client, {
              address: EURC_ADDRESS,
              abi: [{ name: "balanceOf", type: "function", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }], stateMutability: "view" }],
              functionName: "balanceOf",
              args: [address],
            }),
          ]);
          if (!requestIsCurrent()) return;
          const lines = [
            "Connected wallet balances on Arc",
            "",
            `USDC:\n${formatUnits(usdcRaw as bigint, 6)}`,
            `EURC:\n${formatUnits(eurcRaw as bigint, 6)}`,
            "",
            `Connected Wallet (full address):\n${address}`,
            "",
            "Last Updated:\nJust now",
            "Sign in to see your Coretta smart wallet's CCTP chain balances.",
          ];
          const a = msg("assistant", lines.join("\n"));
          setMessages((m) => [...m, a]);
          setPhase("idle");
          return;
        }
        const a = msg(
          "assistant",
          "Connect your wallet or sign in with email to view your wallet address and balance.",
        );
        setMessages((m) => [...m, a]);
        setPhase("idle");
        return;
      } catch {
        if (!requestIsCurrent()) return;
        const a = msg(
          "assistant",
          "I couldn't fetch your wallet details right now. Please try again shortly.",
        );
        setMessages((m) => [...m, a]);
        setPhase("idle");
        return;
      }
    }

    if (/\b(?:otp|verification code|login code|sign[- ]?in code|email delivery|email status|no code|(?:didn['’]t|did not|haven['’]t) (?:get|receive) (?:my |the |an )?(?:email|code))\b/i.test(trimmed)
        && !/\b(?:usdc|eurc|send|transfer|swap|bridge)\b/i.test(trimmed)) {
      try {
        const status = await apiFetch<{
          configured: boolean;
          provider: string;
          fromAddress: string;
          devMode: boolean;
          reason: string;
        }>("/v1/auth/email-status");

        const lines = [
          "Email Delivery Diagnosis",
          "",
          `Provider Configured: ${status.configured ? "Yes (" + status.provider + ")" : "No"}`,
          `Sender Address: ${status.fromAddress}`,
          `Dev Mode Active: ${status.devMode ? "Yes" : "No"}`,
          "",
          `Diagnostic Detail: ${status.reason}`,
        ];
        const a = msg("assistant", lines.join("\n"));
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", a.content, a.id);
        setPhase("idle");
        return;
      } catch {
        const a = msg(
          "assistant",
          "I couldn't check email delivery right now. Please try again shortly."
        );
        setMessages((m) => [...m, a]);
        setPhase("idle");
        return;
      }
    }

    if (/\b(sponsorship|quota|limit|remaining|how many|ai requests|otp requests|transfers left|transfers remaining)\b/i.test(trimmed)) {
      try {
        const usagePath = address
          ? `/v1/user/usage?walletAddress=${encodeURIComponent(address)}`
          : "/v1/user/usage";
        const usage = await apiFetch<import("@coretta/shared").UserUsageMetrics>(usagePath);
        const remainingTx = Math.max(0, usage.sponsoredTxLimit - usage.sponsoredTxCount);
        const remainingAi = Math.max(0, usage.aiRequestLimit - usage.aiRequestCount);
        const remainingOtp = Math.max(0, usage.otpRequestLimit - usage.otpRequestCount);
        const hrs = Math.floor(usage.resetInSeconds / 3600);
        const mins = Math.floor((usage.resetInSeconds % 3600) / 60);

        const lines = [
          "Live Usage Summary",
          "",
          usage.walletAddress
            ? `Wallet: ${usage.walletAddress}`
            : "Wallet: (account-level; connect a wallet for per-address tracking)",
          `Live: ${usage.live ? "yes" : "no"}`,
          `User Tier: ${usage.userTier.toUpperCase()}`,
          "Per-token payment limits and pending reservations are in Settings > Payments > Guard.",
          "USDC and EURC aren't combined as a dollar balance. Fee sponsorship isn't guaranteed.",
          `Legacy remittance quota: ${usage.sponsoredTxCount} / ${usage.sponsoredTxLimit} (Remaining: ${remainingTx})`,
          `AI Requests Used: ${usage.aiRequestCount} / ${usage.aiRequestLimit} (Remaining: ${remainingAi})`,
          `OTP Requests Used: ${usage.otpRequestCount} / ${usage.otpRequestLimit} (Remaining: ${remainingOtp})`,
          `Voice Requests: ${usage.voiceRequestCount}`,
          `Swap Requests: ${usage.swapRequestCount}`,
          `Ownership Signatures: ${usage.signatureRequestCount}`,
          `Wallet Connections: ${usage.connectionCount}`,
          `Tx Simulations: ${usage.txSimulationCount}`,
          `Batch Transactions: ${usage.batchTxCount}`,
          "",
          `Quota Resets In: ${hrs}h ${mins}m`,
        ];
        const a = msg("assistant", lines.join("\n"));
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", a.content, a.id);
        setPhase("idle");
        return;
      } catch {
        const a = msg(
          "assistant",
          "Could not retrieve live usage stats. Please ensure you are logged in."
        );
        setMessages((m) => [...m, a]);
        setPhase("idle");
        return;
      }
    }

    if (/\b(what network|network used|which network)\b/i.test(trimmed)) {
      const a = msg(
        "assistant",
        "Network Settlement Summary\n\nPrimary Network: Arc Testnet (Chain ID: 5042002)\nSettlement Layer: Arc Native USDC\nFinality: Sub-second finality is a core Arc property\nFees: Circle Paymaster v0.7 can charge compatible smart accounts in USDC"
      );
      setMessages((m) => [...m, a]);
      void persistMessage("assistant", a.content, a.id);
      setPhase("idle");
      return;
    }

    let intentInput = instructionSelection && "instruction" in instructionSelection
      ? instructionSelection.instruction : completedInstruction ?? trimmed;
    const normalized = normalizeInformalSend(intentInput);
    const referencesPreviousAddress = referencesPreviousRecipient(intentInput);
    const requestsPreviousAddressSend = referencesPreviousAddress && !isPaymentDiscussion(intentInput) &&
      !paymentPause(intentInput) && /^(?:send|transfer|pay|swap|convert|exchange|bridge|move|route|remit|forward)\b/i.test(normalized);
    // Keep independent actions intact. Resolve a historical reference only when
    // its own action is selected, never by synthesizing a new payment.
    const asksHistoryQuestion = !retryRequested && !splitPaymentInstructions(normalized) && (
      (referencesPreviousAddress && (requestsPreviousAddressSend || !/\b(?:send|transfer|pay|swap|bridge)\b/i.test(intentInput))) ||
      /\b(last|previous)\s+(?:successful|settled)?\s*(?:transfer|transaction)\b/i.test(trimmed) ||
      /\bwho\s+did\s+i\s+(?:send|pay)\b/i.test(trimmed) ||
      /\bwhat\s+address\s+did\s+i\s+(?:send|pay)\b/i.test(trimmed));
    const historyPeriod = getHistoryPeriod(requestsPreviousAddressSend ? normalized : trimmed);

    if (isSpendingQuestion(trimmed)) {
      if (!historyPeriod) return answer("Which period should I check for spending, today, yesterday, this month, last month or the last 7 or 30 days?");
      if (!transactionHistoryEnabled) return answer("Enable transaction history in Settings to check settled transfers.");
      try {
        const summary = await apiFetch<{ totals: Array<{ amount: string; asset: string }> }>("/v1/ai/transactions/summary", {
          method: "POST", body: JSON.stringify({ period: historyPeriod, timezoneOffsetMinutes: new Date().getTimezoneOffset() }),
        });
        return answer("Settled outgoing transfers created in that period: " +
          (summary.totals.map(t => t.amount + " " + t.asset).join(", ") || "none found") +
          ". This excludes fees and activity outside the transfer history.");
      } catch { return answer("I couldn't verify your settled transfers for that period."); }
    }
    if (asksHistoryQuestion) {
      if (requestsPreviousAddressSend) pendingDraftRef.current = null;
      if (!transactionHistoryEnabled) {
        const content = composeDamianResponse(
          { event: "history_permission_required" },
          { length: responseLength },
        );
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
      try {
        const response = await apiFetch<{
          transfer: null | {
            id: string;
            direction: "sent" | "received";
            amount: string;
            asset: string;
            state: string;
            destinationAddress: string | null;
            counterpartyAddress: string | null;
            txHash: string | null;
            failureReason: string | null;
            createdAt: string;
            settledAt: string | null;
          };
        }>(
          `/v1/ai/transactions/last-settled?timezoneOffsetMinutes=${new Date().getTimezoneOffset()}${
            historyPeriod ? `&period=${historyPeriod}` : ""
          }`,
        );
        if (!requestIsCurrent()) return;
        const transfer = response.transfer;
        if (!transfer?.destinationAddress) {
          const content = composeDamianResponse(
            { event: "history_empty" },
            { length: responseLength },
          );
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
          setPhase("idle");
          return;
        }
        if (requestsPreviousAddressSend) {
          const bound = bindPreviousRecipient(normalized, transfer.destinationAddress);
          if (transfer.direction !== "sent" || !["SETTLED", "INCLUDED"].includes(transfer.state) || !bound)
            return answer("I couldn't verify one settled outgoing destination. Please give the full address.");
          intentInput = bound;
        } else {
          const content = composeDamianResponse(
            { event: "history_list", items: [transfer] },
            { length: responseLength, seed: transfer.id },
          );
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
          setPhase("idle");
          return;
        }
      } catch {
        const content = composeDamianResponse(
          { event: "history_unavailable" },
          { length: responseLength },
        );
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
    }

    const totalForRecipient = /\bhow much (?:have )?i (?:sent|paid)(?: to)?\s+(.+?)[?.!]*$/i.exec(
      trimmed,
    );
    if (totalForRecipient) {
      if (!transactionHistoryEnabled) {
        const content = composeDamianResponse(
          { event: "history_permission_required" },
          { length: responseLength },
        );
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
      try {
        const rawLabel = totalForRecipient[1].trim();
        const label = rawLabel
          .replace(/\s+(?:today|yesterday|this month|last month|last 7 days|last 30 days)$/i, "")
          .trim();
        const summary = await apiFetch<{
          totals: Array<{ amount: string; count: number; asset: string }>;
        }>(
          "/v1/ai/transactions/summary",
          {
            method: "POST",
            body: JSON.stringify({
              label,
              period: historyPeriod,
              timezoneOffsetMinutes: new Date().getTimezoneOffset(),
            }),
          },
        );
        const content = summary.totals.length
          ? `You've sent ${summary.totals
              .map((total) => `${total.amount} ${total.asset}`)
              .join(" and ")} across ${summary.totals.reduce((count, total) => count + total.count, 0)} settled transfer${
              summary.totals.reduce((count, total) => count + total.count, 0) === 1 ? "" : "s"
            }.`
          : "I couldn't find any settled transfers matching that recipient and period.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      } catch {
        const content = "I couldn't resolve that saved recipient or calculate the settled total.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
    }

    const historyQuery = retryRequested ? null : parseDamianHistoryQuery(trimmed);
    if (historyQuery) {
      if (!transactionHistoryEnabled) {
        const content = composeDamianResponse(
          { event: "history_permission_required" },
          { length: responseLength },
        );
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
      try {
        const response = await apiFetch<{
          transfers: Array<{
            id: string;
            direction: "sent" | "received";
            amount: string;
            asset: string;
            state: string;
            destinationAddress: string | null;
            counterpartyAddress: string | null;
            txHash: string | null;
            failureReason: string | null;
            createdAt: string;
            settledAt: string | null;
          }>;
        }>("/v1/ai/transactions/search", {
          method: "POST",
          body: JSON.stringify({
            ...historyQuery,
            timezoneOffsetMinutes: new Date().getTimezoneOffset(),
          }),
        });
        const content = response.transfers.length
          ? composeDamianResponse(
              {
                event: "history_list",
                items: response.transfers.map((transfer) => ({
                  ...transfer,
                  failureReason: transfer.failureReason
                    ? humanizeTxFailure(new Error(transfer.failureReason))
                    : null,
                })),
              },
              { length: responseLength, seed: trimmed },
            )
          : composeDamianResponse(
              { event: "history_empty" },
              { length: responseLength },
            );
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      } catch {
        const content = composeDamianResponse(
          { event: "history_unavailable" },
          { length: responseLength },
        );
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
    }

    const failedDraft =
      lastFailedDraftRef.current?.token === sessionToken &&
      isFreshDraft(lastFailedDraftRef.current.updated)
        ? lastFailedDraftRef.current.draft
        : null;
    const previous = retryRequested
      ? failedDraft
      : activePendingDraft;
    if (!requestIsCurrent()) return;
    const result = parseUserIntent(intentInput, instructionSelection || completedInstruction ? null : previous);
    if (!result.ok && !result.draft && !isPaymentDiscussion(trimmed) && !retryRequested)
      pendingDraftRef.current = null;
    if (instructionSelection && "instruction" in instructionSelection && paymentInstructionsRef.current) {
      paymentInstructionsRef.current.selectedIndex = instructionSelection.index;
    }
    if (!result.ok) {
      if (result.instructions) {
        pendingDraftRef.current = null;
        paymentInstructionsRef.current = {
          updated: Date.now(), instructions: result.instructions, submittedIndices: [],
          token: sessionToken, epoch: conversationEpochRef.current,
        };
      }
      if (result.draft) {
        pendingDraftRef.current = {
          updated: Date.now(), draft: structuredClone(result.draft),
          token: sessionToken,
        };
      }
      let content = result.message;
      if (result.reason !== "blocked" && !result.requiresClarification && getApiToken()) {
        try {
          const response = await apiFetch<{ available: boolean; reply: string | null; reason?: string; suggestion?: string }>(
            "/v1/ai/respond",
            {
              method: "POST",
              body: JSON.stringify({ conversationId: conversationIdRef.current ?? await ensureConversation(), message: trimmed }),
            },
          );
          if (!requestIsCurrent()) return;
          if (response.available && response.reply) {
            content = response.reply;
            // A suggestion is single-use. Only the user's next explicit preview
            // request can route it through the normal parser and all checks.
            if (sessionToken && response.suggestion && parseUserIntent(response.suggestion).ok) {
              suggestionRef.current = { instruction: response.suggestion, token: sessionToken, epoch, updated: Date.now() };
            }
          }
          else if (response.reason !== "not_configured") content = "Damian’s language service is temporarily unavailable. " + content;
        } catch (error) {
          content = error instanceof ApiError && error.status === 429
            ? "You've reached today's Damian request limit. " + content
            : "Damian’s language service is temporarily unavailable. " + content;
        }
      }
      if (!requestIsCurrent()) return;
      const a = msg("assistant", content);
      setMessages((m) => [...m, a]);
      void persistMessage("assistant", content, a.id);
      setPhase("idle");
      return;
    }

    if (executionsInFlight > 0) {
      const content = composeDamianResponse(
        { event: "transaction_busy" },
        { length: responseLength },
      );
      const a = msg("assistant", content);
      setMessages((m) => [...m, a]);
      void persistMessage("assistant", content, a.id);
      setPhase("idle");
      return;
    }

    workingRef.current = undefined;
    const previewBase = { ...result.preview };
    if (!requestIsCurrent()) return;
    // A new standalone payment replaces the list. Corrections and selected parts retain it.
    if (!instructionSelection && (suggested || (!completedInstruction && parseUserIntent(intentInput).ok))) paymentInstructionsRef.current = null;
    const editableDraft = structuredClone(result.preview);
    pendingDraftRef.current = null;
    const preparingContent = composeDamianResponse(
      {
        event: "transaction_preparing",
        facts: {
          action: previewBase.action,
          receiveAsset: previewBase.receiveAsset,
          amount: previewBase.amount,
          asset: previewBase.asset,
          recipient: displayAccountWalletRecipient(previewBase.recipient),
          network: previewBase.network,
        },
      },
      { length: responseLength, seed: `${trimmed}:preparing` },
    );
    const preparingMessage = msg("assistant", preparingContent);
    setMessages((messages) => [...messages, preparingMessage]);
    void persistMessage("assistant", preparingContent, preparingMessage.id);

    const recipientLooksLikeAddress = /^0x[a-fA-F0-9]{40}$/.test(previewBase.recipient);
    const recipientLooksLikeEmail = /^[\w.+-]+@[\w.-]+\.\w+$/.test(previewBase.recipient);
    const recipientIsPlaceholder = previewBase.recipient.startsWith("__BOUND_");
    const isSend =
      previewBase.action === "sendUSDC" ||
      previewBase.action === "sendEURC" ||
      previewBase.action === "swapAndSend";

    if (isSend) {
      try {
        const resolveEmail = async (email: string) => {
          const result = await apiFetch<{ status: string; address?: string; message?: string }>("/v1/recipients/email/lookup", {
            method: "POST", body: JSON.stringify({ email, chain: previewBase.sourceChain ?? "Arc_Testnet" }),
          });
          if (result.status !== "ready" || !result.address || !/^0x[a-fA-F0-9]{40}$/.test(result.address)) {
            throw new Error(`${email}: ${result.message ?? "No verified receiving wallet is available."}`);
          }
          return result.address;
        };
        if (previewBase.batch?.length) {
          for (const entry of previewBase.batch) if (entry.identityType === "email") {
            entry.displayAddress = await resolveEmail(entry.name);
          }
        } else if (recipientLooksLikeEmail) {
          previewBase.recipientIdentity = previewBase.recipientIdentity ?? previewBase.recipient;
          previewBase.recipient = await resolveEmail(previewBase.recipientIdentity);
        }
      } catch (error) {
        const a = msg("assistant", `${error instanceof Error ? error.message : "The recipient lookup couldn't be completed."} No payment was prepared and no wallet was created.`);
        if (!requestIsCurrent()) return;
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", a.content, a.id);
        setPhase("idle");
        return;
      }
    }

    if (previewBase.action === "bridgeUSDC" || previewBase.action === "swapAndBridge") {
      try {
        const resolveBridgeIdentity = async (recipient: string, destinationChain: string) => {
          if (/^0x[a-fA-F0-9]{40}$/.test(recipient) || recipient === BOUND_SMART_WALLET || recipient === BOUND_MAIN_WALLET) return recipient;
          const resolved = await apiFetch<{ address: string }>("/v1/bridge/recipients/resolve", {
            method: "POST", body: JSON.stringify({ recipient, destinationChain }),
          });
          if (!/^0x[a-fA-F0-9]{40}$/.test(resolved.address)) throw new Error("The recipient lookup didn't return a valid destination wallet.");
          return resolved.address;
        };
        if (previewBase.batch?.length) {
          for (const entry of previewBase.batch) {
            entry.name = await resolveBridgeIdentity(entry.name, entry.destinationChain ?? previewBase.destinationChain!);
            entry.displayAddress = entry.name;
          }
        } else {
          previewBase.recipient = await resolveBridgeIdentity(previewBase.recipient, previewBase.destinationChain!);
        }
        if (!requestIsCurrent()) return;
      } catch (error) {
        if (!requestIsCurrent()) return;
        const content = error instanceof Error ? error.message : "I couldn't resolve the bridge recipient. Use a full destination wallet address.";
        const response = msg("assistant", content);
        setMessages((messages) => [...messages, response]);
        void persistMessage("assistant", content, response.id);
        setPhase("idle");
        return;
      }
    }

    if (
      isSend &&
      !previewBase.batch?.length &&
      !recipientLooksLikeAddress &&
      !recipientLooksLikeEmail &&
      !recipientIsPlaceholder
    ) {
      if (previewBase.sourceChain && previewBase.sourceChain !== "Arc_Testnet") {
        return answer("Saved names are verified on Arc only. Please give the full address or a registered Coretta email for " + previewBase.network + ".");
      }
      if (!savedRecipientsEnabled) {
        const content =
          "Saved recipients are off, so I can't resolve that label. Paste the full address or enable Saved recipients in Settings.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
      try {
        const resolution = await apiFetch<{
          status: "resolved" | "ambiguous" | "not_found";
          matches: Array<{
            id: string;
            label: string;
            address: string;
            isPreferred: boolean;
          }>;
        }>("/v1/ai/saved-recipients/resolve", {
          method: "POST",
          body: JSON.stringify({ label: previewBase.recipient, network: "arc-testnet" }),
        });
        if (resolution.status === "not_found" || resolution.matches.length === 0) {
          const content = `I don't have a saved address for ${previewBase.recipient}. Paste the full address or save it in Settings.`;
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
          setPhase("idle");
          return;
        }
        if (resolution.status === "ambiguous") {
          const options = resolution.matches
            .map(
              (recipient, index) =>
                `${index + 1}. ${recipient.label}, ${recipient.address.slice(0, 8)}...${recipient.address.slice(-6)}`,
            )
            .join("\n");
          const content = `I found more than one saved address for ${previewBase.recipient}:\n\n${options}\n\nPaste the address you want to use.`;
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
          setPhase("idle");
          return;
        }
        if (resolution.status !== "resolved" || !matchesSavedAddress(previewBase.recipient, resolution.matches))
          return answer("I couldn't verify an exact saved contact. Please enter the full wallet address.");
        previewBase.recipient = resolution.matches[0].address;
      } catch {
        const content = "I couldn't resolve that saved recipient right now.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
    }

    if (isSend && previewBase.batch?.length) {
      const resolvedBatch = [];
      for (const entry of previewBase.batch) {
        if (entry.identityType !== "name") {
          resolvedBatch.push(entry);
          continue;
        }
        if (previewBase.sourceChain && previewBase.sourceChain !== "Arc_Testnet") {
          return answer("Use an address or registered email for every recipient on " + previewBase.network + ". Saved names are verified on Arc only.");
        }
        if (!savedRecipientsEnabled) {
          const content = `Saved recipients are off, so I can't resolve ${entry.name}. Paste a full address or email, or enable Saved recipients in Settings.`;
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
          setPhase("idle");
          return;
        }
        const resolution = await apiFetch<{
          status: "resolved" | "ambiguous" | "not_found";
          matches: Array<{ label: string; address: string }>;
        }>("/v1/ai/saved-recipients/resolve", {
          method: "POST",
          body: JSON.stringify({ label: entry.name, network: "arc-testnet" }),
        }).catch(() => null);
        if (!requestIsCurrent()) return;
        if (!resolution || resolution.status !== "resolved" || !matchesSavedAddress(entry.name, resolution.matches)) {
          const content = `I couldn't resolve ${entry.name} to one saved address. Use the exact full address or email before I prepare this plan.`;
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
          setPhase("idle");
          return;
        }
        resolvedBatch.push({
          ...entry,
          name: resolution.matches[0].address,
          displayAddress: resolution.matches[0].address,
          identityType: "address" as const,
        });
      }
      previewBase.batch = resolvedBatch;
    }

    const batchUsesAccountWallet = previewBase.batch?.some(
      (entry) =>
        entry.name === BOUND_SMART_WALLET || entry.name === BOUND_MAIN_WALLET,
    );
    if (batchUsesAccountWallet && previewBase.batch) {
      if (!getApiToken()) {
        const content =
          "Sign in to Coretta first so I can resolve the wallets attached to your account.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
      try {
        const bindings = await apiFetch<AccountWalletBindings>("/v1/me");
        const resolvedBatch = [];
        for (const entry of previewBase.batch) {
          if (
            entry.name !== BOUND_SMART_WALLET &&
            entry.name !== BOUND_MAIN_WALLET
          ) {
            resolvedBatch.push(entry);
            continue;
          }
          const resolved = resolveAccountWalletRecipient(
            entry.name as AccountWalletPlaceholder,
            bindings,
          );
          if (!resolved.ok) {
            const content =
              resolved.reason === "smart_wallet_missing"
                ? "Your Coretta smart wallet is not ready yet. Complete account setup before bridging to it."
                : "No external wallet is linked to this Coretta account. Link and verify one in Settings, or use your Coretta smart wallet instead.";
            const a = msg("assistant", content);
            setMessages((m) => [...m, a]);
            void persistMessage("assistant", content, a.id);
            setPhase("idle");
            return;
          }
          resolvedBatch.push({
            ...entry,
            name: resolved.address,
            displayAddress: resolved.address,
            identityType: "address" as const,
          });
        }
        previewBase.batch = resolvedBatch;
      } catch {
        const content =
          "I couldn't resolve the wallets attached to your Coretta account. Try again shortly.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
    }

    if (
      previewBase.recipient === BOUND_SMART_WALLET ||
      previewBase.recipient === BOUND_MAIN_WALLET
    ) {
      const token = getApiToken();
      if (!token) {
        const a = msg(
          "assistant",
          "Sign in to Coretta first so I can resolve the wallet already attached to your account.",
        );
        setMessages((m) => [...m, a]);
        setPhase("idle");
        return;
      }
      try {
        const placeholder = previewBase.recipient as AccountWalletPlaceholder;
        const bindings = await apiFetch<AccountWalletBindings>("/v1/me");
        const resolved = resolveAccountWalletRecipient(placeholder, bindings);
        if (!resolved.ok) {
          const content =
            resolved.reason === "smart_wallet_missing"
              ? "Your Coretta smart wallet is not provisioned yet. Complete account setup before bridging to it."
              : "No external wallet is linked to this Coretta account. Link and verify one in Settings, or say “my Coretta wallet” instead.";
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
          setPhase("idle");
          return;
        }
        // Keep the full account-bound address through risk checks, estimates, and execution.
        previewBase.recipient = resolved.address;
      } catch {
        const content = "I couldn't resolve the wallet attached to your Coretta account. Try again shortly.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
    }

    if (!requestIsCurrent()) return;
    const riskGroups = new Map<string, string[]>();
    for (const entry of previewBase.batch ?? []) {
      const wallet = entry.identityType === "email" ? entry.displayAddress : entry.name;
      if (!wallet || !/^0x[a-f\d]{40}$/i.test(wallet)) return answer("I couldn't verify every wallet in this plan. No preview was created.");
      const chain =
        entry.destinationChain ?? previewBase.destinationChain ?? "Arc_Testnet";
      const addresses = riskGroups.get(chain) ?? [];
      if (addresses.some(address => address.toLowerCase() === wallet.toLowerCase()))
        return answer("Two recipients resolve to the same wallet on this network. Please combine those amounts.");
      addresses.push(wallet);
      riskGroups.set(chain, addresses);
    }
    if (/^0x[a-fA-F0-9]{40}$/.test(previewBase.recipient)) {
      const chain = previewBase.destinationChain ?? "Arc_Testnet";
      const addresses = riskGroups.get(chain) ?? [];
      addresses.push(previewBase.recipient);
      riskGroups.set(chain, addresses);
    }
    if (riskGroups.size > 0) {
      try {
        for (const [chain, addresses] of riskGroups) {
          const risk = await apiFetch<{
            allowed: boolean;
            assessments: Array<{
              address: string;
              allowed: boolean;
              category: string;
              message: string;
            }>;
          }>("/v1/security/recipients/check", {
            method: "POST",
            body: JSON.stringify({ chain, addresses }),
          });
          const blocked = risk.assessments.find(
            (assessment) => !assessment.allowed,
          );
          if (!risk.allowed || blocked) {
            const content =
              blocked?.message ??
              "Coretta blocked this recipient after its safety check.";
            const a = msg("assistant", content);
            setMessages((m) => [...m, a]);
            void persistMessage("assistant", content, a.id);
            setPhase("idle");
            return;
          }
        }
      } catch (error) {
        const content =
          error instanceof Error
            ? `I couldn't verify the recipient safely: ${error.message}`
            : "I couldn't verify the recipient safely. No preview was created.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
    }

    if (isSend && previewBase.sourceChain && previewBase.sourceChain !== "Arc_Testnet") {
      try {
        if (previewBase.batch?.length) throw new Error("Multi-recipient sends on this network need separate previews for now. Nothing was sent. Arc batches and cross-chain bridge batches remain available.");
        const quote = await apiFetch<{ quoteToken: string; expiresAt: string; recipientAddress: string; executionGasCeiling: string; gasAsset: string }>("/v1/sends/preview", {
          method: "POST", body: JSON.stringify({ chain: previewBase.sourceChain, asset: previewBase.asset, amount: previewBase.amount,
            recipient: previewBase.recipientIdentity ?? previewBase.recipient }),
        });
        if (quote.recipientAddress.toLowerCase() !== previewBase.recipient.toLowerCase())
          return answer("The quoted wallet changed during verification. Please request a fresh preview.");
        previewBase.recipient = quote.recipientAddress;
        previewBase.sendQuoteToken = quote.quoteToken;
        previewBase.quoteExpiresAt = quote.expiresAt;
        previewBase.sponsorship = "user-paid";
        previewBase.transactionFee = `${quote.executionGasCeiling} ${quote.gasAsset} execution gas ceiling`;
        previewBase.riskWarning = "Direct send on the selected network. This quote doesn't guarantee gas sponsorship or cap additional network charges.";
      } catch (error) {
        if (!requestIsCurrent()) return;
        const a = msg("assistant", error instanceof Error ? error.message : "I couldn't verify the send balance and fees. No preview was created.");
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", a.content, a.id);
        setPhase("idle");
        return;
      }
    }

    const isSwap =
      previewBase.action === "swapUSDCtoEURC" ||
      previewBase.action === "swapEURCtoUSDC" ||
      previewBase.action === "swapAndSend" ||
      previewBase.action === "swapAndBridge";
    const isBridge = previewBase.action === "bridgeUSDC";
    if (isBridge && !previewBase.bridgeOperationId && !previewBase.bridgeBatchId) {
      if (!getApiToken() || !previewBase.destinationChain) {
        const content = "Sign in first so I can verify the CCTP route and fee estimate.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
      try {
        const bridgeRecipients = (previewBase.batch ?? []).map((recipient) => ({
          recipientAddress: recipient.name,
          amount: recipient.amount,
          destinationChain:
            recipient.destinationChain ?? previewBase.destinationChain!,
        }));
        const estimate = await apiFetch<{
          ok: true;
          amount: string;
          totalAmount?: string;
          quoteToken?: string;
          expiresAt?: string;
          legs?: Array<{ quoteToken?: string; expiresAt?: string }>;
          feeTotal: string;
          feeDisplay?: string;
          quotedAt: string;
        }>(previewBase.batch?.length ? "/v1/bridge/batches/estimate" : "/v1/bridge/estimate", {
          method: "POST",
          body: JSON.stringify({
            sourceChain: previewBase.sourceChain ?? "Arc_Testnet",
            destinationChain: previewBase.destinationChain,
            ...(previewBase.batch?.length
              ? { recipients: bridgeRecipients }
              : {
                  recipientAddress: previewBase.recipient,
                  amount: previewBase.amount,
                }),
          }),
        });
        if (estimate.totalAmount && decimalToMicro(estimate.totalAmount) !== decimalToMicro(previewBase.amount))
          return answer("The estimated total differs from the requested amount. No bridge preview was created.");
        if (previewBase.batch && estimate.legs?.length !== previewBase.batch.length)
          return answer("I couldn't verify an estimate for every bridge leg. No preview was created.");
        previewBase.bridgeQuoteToken = estimate.quoteToken;
        previewBase.quoteExpiresAt = [estimate.expiresAt, ...(estimate.legs ?? []).map(leg => leg.expiresAt)]
          .filter((time): time is string => Boolean(time)).sort((a,b) => Date.parse(a) - Date.parse(b))[0];
        if (previewBase.batch && estimate.legs) {
          previewBase.batch = previewBase.batch.map((recipient, index) => ({ ...recipient, quoteToken: estimate.legs?.[index]?.quoteToken }));
        }
        previewBase.estimatedBridgeFee = estimate.feeTotal;
        previewBase.transactionFee = `${estimate.feeDisplay ?? `${estimate.feeTotal} USDC`} estimated${previewBase.batch?.length ? " across all legs" : ""}`;
        previewBase.quotedAt = estimate.quotedAt;
      } catch (error) {
        const content =
          error instanceof Error
            ? `I couldn't get a CCTP estimate: ${error.message}`
            : "I couldn't get a CCTP estimate. No preview was created.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
    }
    if (isSwap) {
      if (!getApiToken()) {
        const content =
          "Sign in first so I can request a live swap quote. I won't infer a swap output amount.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        setPhase("idle");
        return;
      }
      const tokenIn = previewBase.asset as "USDC" | "EURC";
      const tokenOut = previewBase.receiveAsset as "USDC" | "EURC";
      try {
        const quote = await apiFetch<{
          ok: true;
          amountOut: string;
          quotedAt: string;
          quoteToken: string;
          expiresAt: string;
          minimumOutput: string;
        }>("/v1/swap/estimate", {
          method: "POST",
          body: JSON.stringify({ tokenIn, tokenOut, amountIn: previewBase.amount }),
        });
        if (!requestIsCurrent()) return;
        previewBase.receiveAmount = quote.amountOut;
        previewBase.swapQuoteToken = quote.quoteToken;
        previewBase.quoteExpiresAt = quote.expiresAt;
        previewBase.minimumReceiveAmount = quote.minimumOutput;
        previewBase.quoteStatus = "ready";
        previewBase.quotedAt = quote.quotedAt;
        if (
          previewBase.action === "swapAndSend" &&
          previewBase.allocation === "equal-output" &&
          previewBase.batch?.length
        ) {
          const allocations = allocateEqualAmounts(quote.amountOut, previewBase.batch.length);
          if (!allocations) {
            const content = `The live quote is too small to divide into ${previewBase.batch.length} non-zero payments. Reduce the recipient count or increase the swap amount.`;
            const a = msg("assistant", content);
            setMessages((m) => [...m, a]);
            void persistMessage("assistant", content, a.id);
            setPhase("idle");
            return;
          }
          previewBase.batch = previewBase.batch.map((recipient, index) => ({
            ...recipient,
            amount: allocations[index],
          }));
          previewBase.totalAmount = quote.amountOut;
          previewBase.riskWarning =
            assessBatchRisk(previewBase.batch, quote.amountOut) ?? previewBase.riskWarning;
        }
        if (previewBase.action === "swapAndSend" && !previewBase.totalAmount) {
          previewBase.totalAmount = quote.amountOut;
        }
        if (previewBase.action === "swapAndBridge" && !previewBase.totalAmount) {
          previewBase.totalAmount = quote.amountOut;
        }
        if (
          (previewBase.action === "swapAndSend" ||
            previewBase.action === "swapAndBridge") &&
          previewBase.totalAmount &&
          decimalToMicro(quote.amountOut) < decimalToMicro(previewBase.totalAmount)
        ) {
          const requestedLeg =
            previewBase.action === "swapAndBridge" ? "bridge leg" : "payment leg";
          const content = `The live quote returns about ${quote.amountOut} ${tokenOut}, which is less than the ${previewBase.totalAmount} ${tokenOut} in your ${requestedLeg}. Reduce that amount or increase the swap amount.`;
          const a = msg("assistant", content);
          setMessages((m) => [...m, a]);
          void persistMessage("assistant", content, a.id);
          setPhase("idle");
          return;
        }
      } catch (error) {
        const content =
          error instanceof Error
            ? `I couldn't get a live swap quote: ${error.message}`
            : "I couldn't get a live swap quote. No preview was created.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
    }

    if (previewBase.action === "swapAndBridge") {
      if (
        !getApiToken() ||
        !previewBase.destinationChain ||
        !previewBase.totalAmount
      ) {
        const content =
          "I couldn't lock the swap and bridge plan because its destination or bridge amount is missing.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
      try {
        const estimate = await apiFetch<{
          ok: true;
          feeTotal: string;
          feeDisplay?: string;
          quotedAt: string;
          quoteToken?: string;
          expiresAt?: string;
        }>("/v1/bridge/estimate", {
          method: "POST",
          body: JSON.stringify({
            sourceChain: previewBase.sourceChain ?? "Arc_Testnet",
            destinationChain: previewBase.destinationChain,
            recipientAddress: previewBase.recipient,
            amount: previewBase.totalAmount,
          }),
        });
        previewBase.estimatedBridgeFee = estimate.feeTotal;
        previewBase.transactionFee = `${estimate.feeDisplay ?? `${estimate.feeTotal} USDC`} estimated`;
        previewBase.bridgeQuoteToken = estimate.quoteToken;
        if (estimate.expiresAt && (!previewBase.quoteExpiresAt || Date.parse(estimate.expiresAt) < Date.parse(previewBase.quoteExpiresAt)))
          previewBase.quoteExpiresAt = estimate.expiresAt;
        previewBase.quotedAt = estimate.quotedAt;
      } catch (error) {
        const content =
          error instanceof Error
            ? `I couldn't get a CCTP estimate for the second step: ${error.message}`
            : "I couldn't get a CCTP estimate for the second step. No preview was created.";
        const a = msg("assistant", content);
        setMessages((m) => [...m, a]);
        void persistMessage("assistant", content, a.id);
        setPhase("idle");
        return;
      }
    }

    if (!requestIsCurrent()) return;
    const locked = await buildLockedPreview(previewBase);
    if (!requestIsCurrent()) return;
    if (!(Date.now() < previewExpiry(locked))) return answer("The quote expired. Please request a fresh preview.");
    pendingDraftRef.current = { updated: locked.createdAt, draft: editableDraft, token: sessionToken };
    lockedSessionRef.current = sessionToken;
    lockedRef.current = locked;
    setPreview(locked);
    setPhase("preview");

    const sendAsset =
      locked.action === "swapAndSend" || locked.action === "swapAndBridge"
        ? locked.receiveAsset
        : locked.asset;
    const details = [
      ...locked.steps.map((step, index) =>
        step.detail ? `${index + 1}. ${step.label}\n${step.detail}` : `${index + 1}. ${step.label}`,
      ),
      "",
      ...(locked.receiveAsset && locked.receiveAmount
        ? [
            `Live quote: ${locked.amount} ${locked.asset} → about ${locked.receiveAmount} ${locked.receiveAsset}`,
          ]
        : []),
      ...(locked.batch && locked.batch.length > 1
        ? [
            `Recipients: ${locked.batch.length}`,
            summarizeBatchAllocation(locked.batch, sendAsset ?? locked.asset, locked.allocation),
            `Payment total: ${locked.totalAmount} ${sendAsset}`,
          ]
        : locked.action === "swapAndSend"
          ? [`Payment: ${locked.totalAmount} ${sendAsset} → ${locked.recipient}`]
          : locked.action === "swapAndBridge"
            ? [`Bridge: ${locked.totalAmount} ${sendAsset} → ${locked.recipient}`]
          : locked.action === "sendUSDC" || locked.action === "sendEURC"
            ? [`Payment: ${locked.amount} ${locked.asset} → ${locked.recipient}`]
            : []),
      `Network: ${locked.network}`,
      ...(locked.sponsorship === "user-paid" && locked.transactionFee
        ? [`Transaction fee: ${locked.transactionFee}`]
        : []),
    ];

    const content = composeDamianResponse(
      {
        event: "preview_ready",
        facts: {
          operationId: locked.id,
          stepCount: locked.steps.length,
          amount: locked.amount,
          asset: locked.asset,
          recipient: locked.recipient,
          network: locked.network,
          details,
        },
      },
      { length: responseLength, seed: locked.id },
    );
    const a = msg("assistant", content);
    setMessages((m) => [...m, a]);
    void persistMessage("assistant", a.content, a.id);
  }, [
    address,
    conversationId,
    pendingRecipientSave,
    persistMessage,
    savedRecipientsEnabled,
    transactionHistoryEnabled,
    executionsInFlight,
  ]);

  const confirmAndSign = useCallback(async (expectedId: string, requiresWalletSignature = true) => {
    const current = lockedRef.current;
    if (!current || current.id !== expectedId || confirmingRef.current === expectedId ||
        getApiToken() !== lockedSessionRef.current) return false;

    const valid = await verifyPreviewIntegrity(current);
    if (lockedRef.current !== current || confirmingRef.current === expectedId || getApiToken() !== lockedSessionRef.current) return false;
    if (!valid) {
      pendingDraftRef.current = null;
      setPhase("error");
      setMessages((m) => [
        ...m,
        msg(
          "assistant",
          "This preview has expired or changed. Please ask again to generate a new preview.",
        ),
      ]);
      setPreview(null);
      lockedRef.current = null;
      return false;
    }

    confirmingRef.current = expectedId;
    checkpointDraft(conversationIdRef.current);
    setPhase(requiresWalletSignature ? "awaiting_signature" : "executing");
    return true;
  }, []);

  const markExecuting = useCallback(() => {
    const current = lockedRef.current;
    if (!current) return;
    const instructions = paymentInstructionsRef.current;
    if (instructions?.selectedIndex !== undefined && !instructions.submittedIndices.includes(instructions.selectedIndex)) {
      instructions.submittedIndices.push(instructions.selectedIndex);
    }
    pendingDraftRef.current = null;
    setExecutionsInFlight((count) => count + 1);
    setPhase("idle");
    setPreview(null);
    if (!current) return;
    executionResponseLengthRef.current = responseLengthRef.current;

    const facts = {
      action: current.action,
      receiveAsset: current.receiveAsset,
      operationId: current.id,
      amount: current.amount,
      asset: current.asset,
      recipient: current.recipient,
      network: current.network,
    };
    const content = composeDamianResponse(
      { event: "transaction_processing", facts },
      { length: executionResponseLengthRef.current, seed: current.id },
    );
    const processingMessage = msg("assistant", content);
    setMessages((messages) => [...messages, processingMessage]);
    void persistMessage("assistant", content, processingMessage.id);

    if (executionDelayTimerRef.current) clearTimeout(executionDelayTimerRef.current);
    executionDelayTimerRef.current = setTimeout(() => {
      if (lockedRef.current?.id !== current.id) return;
      const delayedContent = composeDamianResponse(
        { event: "transaction_delayed", facts },
        { length: executionResponseLengthRef.current, seed: current.id },
      );
      const delayedMessage = msg("assistant", delayedContent);
      setMessages((messages) => [...messages, delayedMessage]);
      void persistMessage("assistant", delayedContent, delayedMessage.id);
      executionDelayTimerRef.current = null;
    }, TRANSACTION_DELAY_NOTICE_MS);
  }, [persistMessage]);

  const updateTxCard = useCallback((record: TransactionRecord) => {
    setTxCards((prev) => {
      const idx = prev.findIndex((r) => r.id === record.id);
      let next: TransactionRecord[];
      if (idx >= 0) {
        next = [...prev];
        next[idx] = { ...next[idx], ...record };
      } else {
        next = [record, ...prev];
      }
      txCardsRef.current = next;
      return next;
    });
  }, []);

  const dismissTxCard = useCallback((id: string) => {
    setTxCards((current) => {
      const next = current.filter((record) => record.id !== id);
      txCardsRef.current = next;
      return next;
    });
  }, []);

  const completeExecution = useCallback((
    txHash?: string,
    txId?: string,
    settlement?: {
      transferId?: string;
      outcome?: "settled" | "partial" | "pending" | "approval_pending";
      settledCount?: number;
      pendingCount?: number;
      failedCount?: number;
      totalCount?: number;
      bridgeBatchId?: string;
    },
  ) => {
    const completedPreview = lockedRef.current;
    if (
      completedPreview &&
      settlement?.bridgeBatchId &&
      (settlement.failedCount ?? 0) > 0
    ) {
      const { id: _id, previewHash: _hash, createdAt: _createdAt, ...draft } = completedPreview;
      lastFailedDraftRef.current = {
        updated: Date.now(),
        draft: {
          ...structuredClone(draft),
          bridgeBatchId: settlement.bridgeBatchId,
        },
        token: getApiToken(),
      };
    } else {
      lastFailedDraftRef.current = null;
    }
    if (executionDelayTimerRef.current) {
      clearTimeout(executionDelayTimerRef.current);
      executionDelayTimerRef.current = null;
    }
    setPhase((current) => (current === "thinking" ? current : "idle"));
    setExecutionsInFlight((count) => Math.max(0, count - 1));
    if (txId) {
      const partialSummary = settlement?.outcome === "partial"
        ? `${settlement.settledCount ?? 0} settled, ${settlement.pendingCount ?? 0} pending, and ${settlement.failedCount ?? 0} failed.`
        : undefined;
      updateTxCard({
        id: txId,
        status:
          settlement?.outcome === "partial"
            ? "partial"
            : settlement?.outcome === "settled" || (!settlement?.outcome && txHash)
              ? "settled"
              : "pending",
        asset: lockedRef.current?.asset ?? "USDC",
        amount: lockedRef.current?.amount ?? "0",
        recipient: lockedRef.current?.recipient ?? "",
        txHash,
        network: completedPreview?.network ?? "Unknown",
        timestamp: Date.now(),
        failureReason: partialSummary,
      });
    }
    if (completedPreview) {
      const facts = {
        action: completedPreview.action,
        receiveAsset: completedPreview.receiveAsset,
        operationId: completedPreview.id,
        amount: completedPreview.amount,
        asset: completedPreview.asset,
        recipient: completedPreview.recipient,
        network: completedPreview.network,
        txHash,
        settledCount: settlement?.settledCount,
        pendingCount: settlement?.pendingCount,
        failedCount: settlement?.failedCount,
        totalCount: settlement?.totalCount,
      };
      const event = settlement?.outcome === "partial"
        ? "transaction_partial" as const
        : settlement?.outcome === "approval_pending"
          ? "recipient_approval_pending" as const
        : settlement?.outcome === "settled"
          ? "transaction_settled" as const
        : !txHash || settlement?.outcome === "pending"
          ? "transaction_pending" as const
          : "transaction_settled" as const;
      const content = composeDamianResponse(
        { event, facts },
        { length: executionResponseLengthRef.current, seed: completedPreview.id },
      );
      const completion = {
        ...msg("assistant", content),
        ...(event === "transaction_settled"
          ? { kind: "receipt_offer" as const, receiptTxId: txId }
          : {}),
      };
      setMessages((m) => [...m, completion]);
      void persistMessage("assistant", completion.content, completion.id);

      const completionToken = getApiToken();
      const completionEpoch = conversationEpochRef.current;
      if (event === "transaction_settled" && savedRecipientsEnabled && completionToken) {
        void Promise.all([
          apiFetch<AccountWalletBindings>("/v1/wallet/status"),
          apiFetch<{ recipients: Array<{ address: string }> }>("/v1/ai/saved-recipients"),
        ])
          .then(([bindings, result]) => {
            if (getApiToken() !== completionToken || conversationEpochRef.current !== completionEpoch) return;
            const candidate = externalRecipientSaveCandidate(completedPreview, bindings, address);
            if (!candidate) return;
            const alreadySaved = result.recipients.some(
              (recipient) => recipient.address.toLowerCase() === candidate.toLowerCase(),
            );
            if (alreadySaved) return;
            setPendingRecipientSave({
              stage: "offer",
              address: candidate,
              transferId: settlement?.transferId,
            });
            const offer = msg("assistant", "Want me to save that address for next time?");
            setMessages((m) => [...m, offer]);
            void persistMessage("assistant", offer.content, offer.id);
          })
          .catch(() => undefined);
      }
    }
    setPreview(null);
    lockedRef.current = null;
  }, [address, persistMessage, savedRecipientsEnabled, updateTxCard]);

  const failExecution = useCallback((
    txId: string,
    reason: string,
    txHash?: string,
    recovery?: {
      bridgeOperationId?: string;
      bridgeBatchId?: string;
      bridgeOnly?: boolean;
    },
  ) => {
    const failedPreview = lockedRef.current;
    lastFailedDraftRef.current = null;
    if (failedPreview && (!txHash || recovery?.bridgeOperationId || recovery?.bridgeBatchId || recovery?.bridgeOnly)) {
      const { id: _id, previewHash: _hash, createdAt: _createdAt, ...draft } = failedPreview;
      const retryDraft =
        recovery?.bridgeOnly && draft.action === "swapAndBridge"
          ? {
              ...draft,
              action: "bridgeUSDC" as const,
              amount: draft.totalAmount ?? draft.receiveAmount ?? draft.amount,
              asset: "USDC" as const,
              receiveAsset: undefined,
              receiveAmount: undefined,
              swapRoute: undefined,
              totalAmount: undefined,
              steps: draft.steps.filter((step) => step.kind === "bridge"),
              executionPath: `CCTP to ${draft.destinationChainLabel ?? draft.destinationChain}`,
            }
          : draft;
      lastFailedDraftRef.current = {
        updated: Date.now(),
        draft: {
          ...structuredClone(retryDraft),
          ...(recovery?.bridgeOperationId
            ? { bridgeOperationId: recovery.bridgeOperationId }
            : {}),
          ...(recovery?.bridgeBatchId
            ? { bridgeBatchId: recovery.bridgeBatchId }
            : {}),
        },
        token: getApiToken(),
      };
    }
    if (executionDelayTimerRef.current) {
      clearTimeout(executionDelayTimerRef.current);
      executionDelayTimerRef.current = null;
    }
    setPhase((current) => (current === "thinking" ? current : "idle"));
    setExecutionsInFlight((count) => Math.max(0, count - 1));
    updateTxCard({
      id: txId,
      status: "failed",
      asset: lockedRef.current?.asset ?? "USDC",
      amount: lockedRef.current?.amount ?? "0",
      recipient: lockedRef.current?.recipient ?? "",
      txHash,
      network: failedPreview?.network ?? "Unknown",
      timestamp: Date.now(),
      failureReason: reason,
    });
    setPreview(null);
    lockedRef.current = null;
    const content = composeDamianResponse(
      {
        event: "transaction_failed",
        facts: {
          action: failedPreview?.action,
          receiveAsset: failedPreview?.receiveAsset,
          operationId: failedPreview?.id ?? txId,
          amount: failedPreview?.amount,
          asset: failedPreview?.asset,
          recipient: failedPreview?.recipient,
          network: failedPreview?.network,
          txHash,
          reason,
        },
      },
      { length: executionResponseLengthRef.current, seed: failedPreview?.id ?? txId },
    );
    const failure = msg("assistant", content);
    setMessages((messages) => [...messages, failure]);
    void persistMessage("assistant", failure.content, failure.id);
  }, [persistMessage, updateTxCard]);

  const cancelPreview = useCallback(() => {
    if (executionsInFlight > 0) return;
    suggestionRef.current = null;
    checkpointDraft(conversationIdRef.current);
    lastFailedDraftRef.current = null;
    paymentInstructionsRef.current = null;
    workingRef.current = undefined;
    pendingDraftRef.current = null;
    intentEpochRef.current += 1;
    const cancelled = lockedRef.current;
    setPreview(null);
    lockedRef.current = null;
    setPhase("idle");
    const content = composeDamianResponse(
      {
        event: "preview_cancelled",
        facts: cancelled
          ? {
              operationId: cancelled.id,
              amount: cancelled.amount,
              asset: cancelled.asset,
              recipient: cancelled.recipient,
            }
          : undefined,
      },
      { length: responseLengthRef.current, seed: cancelled?.id },
    );
    const cancelledMessage = msg("assistant", content);
    setMessages((messages) => [...messages, cancelledMessage]);
    void persistMessage("assistant", content, cancelledMessage.id);
  }, [persistMessage, executionsInFlight]);

  return {
    messages,
    phase,
    preview,
    txCards,
    dismissTxCard,
    executionsInFlight,
    submitUserMessage,
    confirmAndSign,
    markExecuting,
    completeExecution,
    failExecution,
    updateTxCard,
    cancelPreview,
    decideIncomingApproval,
    setPhase,
    memoryEnabled,
    conversations,
    conversationId,
    historyOpen,
    setHistoryOpen,
    refreshConversations,
    loadConversation,
    startNewConversation,
    archiveConversation,
    resetSession,
  };
}
