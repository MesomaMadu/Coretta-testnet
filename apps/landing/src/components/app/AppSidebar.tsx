"use client";

import { motion, useReducedMotion } from "framer-motion";
import Link from "next/link";
import { useState } from "react";
import {
  LayoutDashboard,
  MessageSquare,
  Settings,
  Wallet,
  Mail,
  Copy,
  Check,
  Bell,
  Activity,
  TrendingUp,
} from "lucide-react";
import { cn } from "@/lib/utils";
import CRLogo from "@/components/shared/CRLogo";
import { BRAND_NAME } from "@/lib/brand";
import styles from "./AppSidebar.module.css";

interface Props {
  active?: string;
  onDashboardClick: () => void;
  onSettingsClick: () => void;
  onUsageClick: () => void;
  onEarnClick: () => void;
  onChatClick: () => void;
  onApprovalsClick: () => void;
  onActivityClick: () => void;
  onConnectWallet: () => void;
  connected: boolean;
  address?: string;
  email?: string | null;
  unreadCount?: number;
}

const NAV = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, type: "button" as const },
  { id: "chat", label: "Chat", icon: MessageSquare, type: "button" as const },
  { id: "approvals", label: "Approvals", icon: Bell, type: "button" as const },
  { id: "usage", label: "Usage", icon: Wallet, type: "button" as const },
  { id: "earn", label: "Earn", icon: TrendingUp, type: "button" as const },
  { id: "settings", label: "Settings", icon: Settings, type: "button" as const },
  { id: "activity", label: "Activity", icon: Activity, type: "button" as const },
] as const;

/** Compact fintech sidebar for the Coretta workspace. */
export default function AppSidebar({
  active = "dashboard",
  onDashboardClick,
  onSettingsClick,
  onUsageClick,
  onEarnClick,
  onChatClick,
  onApprovalsClick,
  onActivityClick,
  onConnectWallet,
  connected,
  address,
  email,
  unreadCount = 0,
}: Props) {
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const reduce = useReducedMotion();
  const [iconClicks, setIconClicks] = useState<Record<string, number>>({});

  const copyAddress = async () => {
    if (!address) return;
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <aside className="workspace-nav" data-collapsed={collapsed}>
      <div className="nav-brand">
        <button type="button" onClick={() => setCollapsed(v => !v)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed}
          title={collapsed ? "Expand" : "Collapse"}>
          <CRLogo size="md" animate={!reduce} showGlow={false} />
          <span className="nav-label">{BRAND_NAME}</span>
        </button>
      </div>
      <nav aria-label="Main navigation" className="nav-items">
        {NAV.map((item) => {
          const isActive = active === item.id;
          const className = "nav-link nav-" + item.id;
          const inner = (
            <>
              {isActive && (
                <motion.span aria-hidden className="nav-highlight" layoutId="nav-selection"
                  transition={{ duration: reduce ? 0 : 0.6, ease: [0.22, 1, 0.36, 1] }} />
              )}
              <span
                key={iconClicks[item.id] ?? 0}
                aria-hidden="true"
                className={cn("inline-flex shrink-0", styles.icon)}
                data-motion={iconClicks[item.id] ? item.id : undefined}
              >
                <item.icon size={18} strokeWidth={1.75} />
              </span>
              <span className="nav-label">{item.label}</span>
              {item.id === "approvals" && unreadCount > 0 && (
                <span className="nav-unread">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </>
          );

          const onClick =
            item.id === "dashboard"
              ? onDashboardClick
              : item.id === "settings"
                  ? onSettingsClick
                  : item.id === "earn" ? onEarnClick
                  : item.id === "usage"
                    ? onUsageClick
                  : item.id === "chat"
                      ? onChatClick
                      : item.id === "approvals"
                        ? onApprovalsClick
                      : item.id === "activity"
                        ? onActivityClick
                      : undefined;

          return (
            <button
              key={item.id}
              type="button"
              className={className}
              onClick={() => {
                setIconClicks((counts) => ({
                  ...counts,
                  [item.id]: (counts[item.id] ?? 0) + 1,
                }));
                onClick?.();
              }}
              aria-pressed={isActive}
              aria-label={item.label}
              title={item.label}
            >
              {inner}
            </button>
          );
        })}
      </nav>

      <div className="nav-account">
        <Link href="/" aria-label="Back to home" title="Back to home">
          <span aria-hidden className="text-lg">↗</span><span className="nav-label">Back to home</span>
        </Link>
        <div className="nav-identity">
          <button type="button" onClick={onConnectWallet}
            title={email || address || "Log in or connect"} aria-label={email || address || "Log in or connect"}>
            {email ? <Mail size={17} /> : <Wallet size={17} />}
            <span className="nav-label truncate">
              {email || (connected && address ? address.slice(0, 6) + "…" + address.slice(-4) : "Log in or connect")}
            </span>
          </button>
          {!collapsed && !email && connected && address && (
            <button type="button" onClick={() => void copyAddress()} aria-label="Copy address">
              {copied ? <Check size={15} /> : <Copy size={15} />}
            </button>
          )}
        </div>
        <small className="nav-label">{email ? "Privy email" : "Wallet or email"} · Arc Testnet</small>
      </div>
    </aside>
  );
}
