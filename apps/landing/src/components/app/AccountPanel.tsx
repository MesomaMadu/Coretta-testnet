"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Mail, Wallet, UserRound, CircleCheck } from "lucide-react";
import { ApiError, apiFetch, getApiToken } from "@/lib/api";
import { useDisplayPreference } from "@/hooks/useDisplayPreference";
import { arcTestnet } from "@/lib/chains";
import { ProfilePhoto, readPhoto } from "./ProfilePhoto";

type Profile = { username: string | null; bio: string; avatar: string | null };
type Account = Profile & {
  preferredName: string | null;
  identities: { type: "email" | "wallet"; normalizedValue: string }[];
  wallets: { scaAddress: string; chainId: number }[];
};

export default function AccountPanel({ onBack }: { onBack: () => void }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [avatar, setAvatar] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const [showAddress] = useDisplayPreference("smartAddr");
  useEffect(() => {
    const controller = new AbortController();
    const token = getApiToken();
    const update = () => {
      if (getApiToken() === token) return;
      controller.abort();
      setAccount(null);
      setSaving(false);
      setRetry(i => i + 1);
    };
    window.addEventListener("storage", update);
    window.addEventListener("coretta-api-session-updated", update);
    setNotice("Loading your account…");
    void apiFetch<Account>("/v1/me/account", { signal: controller.signal }).then(result => {
      if (controller.signal.aborted || token !== getApiToken()) return;
      setAccount(result);
      setName(result.username ?? "");
      setBio(result.bio);
      setAvatar(result.avatar);
      setNotice("");
    }).catch(() => {
      if (!controller.signal.aborted) setNotice("Couldn’t verify your account. Check your sign-in and retry.");
    });
    return () => {
      controller.abort();
      window.removeEventListener("storage", update);
      window.removeEventListener("coretta-api-session-updated", update);
    };
  }, [retry]);
  async function save() {
    if (!account || saving || reading) return;
    const token = getApiToken();
    setSaving(true);
    setNotice("");
    try {
      const result = await apiFetch<Profile>("/v1/me/account", {
        method: "PATCH", body: JSON.stringify({ username: name.trim() || null, bio, avatar }),
      });
      if (token !== getApiToken()) return;
      setAccount({ ...account, ...result });
      setName(result.username ?? "");
      setBio(result.bio);
      setNotice("Profile saved.");
    } catch (error) {
      if (token === getApiToken()) setNotice(error instanceof ApiError && [409,422].includes(error.status)
        ? error.message : "Couldn’t save your profile. Please retry.");
    } finally { setSaving(false); }
  }
  const accounts = account ? [
    ...account.identities.map(({type, normalizedValue}) => ({
      label: type === "email" ? "Verified email" : "Linked wallet", value: normalizedValue, icon: type === "email" ? Mail : Wallet,
    })),
    ...account.wallets.map(({scaAddress, chainId}) => ({
      label: chainId === arcTestnet.id ? "Coretta smart wallet · Arc" : "Coretta smart wallet",
      value: showAddress ? scaAddress : "Address hidden", icon: Wallet,
    })),
  ] : [];
  return <section className="flex-1 overflow-y-auto px-4 py-6 sm:p-10">
    <div className="mx-auto max-w-2xl space-y-5">
      <button type="button" onClick={onBack} className="flex items-center gap-2 text-sm text-violet-800"><ArrowLeft size={16}/>Dashboard</button>
      <h1 className="text-2xl font-semibold">Profile</h1>
      {!account && <div role="status">{notice} {notice.startsWith("Couldn’t") &&
        <button onClick={() => setRetry(i => i + 1)} className="underline">Retry</button>}</div>}
      {account && <>
        <form onSubmit={event => { event.preventDefault(); void save(); }} className="space-y-4 rounded-3xl border border-violet-100 bg-white p-6 text-sm">
          <div className="flex items-center gap-3">
            <span className="grid size-16 shrink-0 place-items-center rounded-full bg-violet-100 text-violet-700">{avatar ? <ProfilePhoto pixels={avatar}/> : <UserRound />}</span>
            <div><h2 className="break-words text-lg font-semibold">{account.preferredName || "My profile"}</h2>
              <p className="text-violet-800">{account.username ? "@" + account.username : "No username yet"}</p></div>
          </div>
          <div className="flex items-center gap-4">
            <label className="cursor-pointer rounded-full bg-violet-50 px-4 py-2 font-medium text-violet-800 focus-within:ring-2">
              {reading ? "Reading photo…" : "Upload photo"}
              <input type="file" disabled={saving || reading} className="sr-only" accept="image/jpeg,image/png,image/webp"
                onChange={async event => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  const token = getApiToken();
                  setReading(true);
                  try {
                    const pixels = await readPhoto(file);
                    if (token === getApiToken()) { setAvatar(pixels); setNotice("Save profile to apply your photo."); }
                  } catch { setNotice("Choose a valid JPEG, PNG or WebP photo up to 5 MB."); }
                  finally { setReading(false); }
                }}/>
            </label>
            {avatar && <button type="button" disabled={saving || reading} onClick={() => { setAvatar(null); setNotice(""); }}>Remove photo</button>}
          </div>
          <label className="block">Username
            <input className="mt-2 block w-full rounded-xl border border-violet-100 bg-[#faf9fe] p-3" value={name}
              onChange={e => { setName(e.target.value.toLowerCase()); setNotice(""); }} disabled={saving}
              autoCapitalize="none" autoComplete="off" maxLength={24} pattern="[a-z][a-z0-9_]{2,23}" aria-describedby="handle-hint" />
          </label>
          <p id="handle-hint" className="text-xs leading-5 text-slate-600">Start with a letter. Use 3 to 24 letters, numbers or underscores. Your username is private and can’t receive payments.</p>
          <label className="block">Bio
            <textarea rows={3} maxLength={160} value={bio} disabled={saving} onChange={e => { setBio(e.target.value); setNotice(""); }}
              className="mt-2 block w-full rounded-xl border border-violet-100 bg-[#faf9fe] p-3" />
            <span className="block text-right text-xs text-slate-500">{bio.length}/160</span>
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button disabled={saving || reading || (avatar === account.avatar && name === (account.username ?? "") && bio === account.bio)} className="rounded-full bg-[#372751] px-5 py-3 text-white disabled:opacity-50">{saving ? "Saving…" : "Save profile"}</button>
            <span role="status" className="text-sm">{notice}</span>
          </div>
        </form>
        <section className="rounded-3xl border border-violet-100 bg-white p-6">
          <h2 className="mb-2 text-lg font-semibold">Connected accounts</h2>
          {!accounts.length && <p className="text-sm">No verified connections yet.</p>}
          {accounts.map(({ label, value, icon: Icon }, i) => <div key={i} className="flex items-center gap-3 border-b border-violet-50 py-4 text-sm last:border-0">
            <Icon size={19} className="shrink-0 text-violet-700"/>
            <div className="min-w-0 flex-1"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 break-all">{value}</p></div>
            <CircleCheck size={17} className="shrink-0 text-emerald-600"/>
          </div>)}
        </section>
      </>}
    </div>
  </section>;
}
