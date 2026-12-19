import { pino } from "@walletconnect/logger";

export const pairingDismissed = "Connection request reset. Please try again.";

// EthereumProvider logs an Error before rejecting a dismissed QR request.
// Leave the rejection intact so Wagmi can unwind and start another pairing.
export function pairingLogger(report: (entry: object) => void = entry => console.error(entry)) {
  return pino({
    level: "error",
    browser: {
      serialize: true,
      write(entry: object) {
        if ("msg" in entry && entry.msg === pairingDismissed &&
            "type" in entry && entry.type === "Error") return;
        report(entry);
      },
    },
  });
}
