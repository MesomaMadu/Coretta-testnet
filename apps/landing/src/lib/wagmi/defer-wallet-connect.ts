import type { CreateConnectorFn } from "@wagmi/core";

// Wagmi probes every provider at startup. Only restore a previously paired
// WalletConnect session, or start the SDK when the user picks this connector.
export function deferWalletConnect(factory: CreateConnectorFn): CreateConnectorFn {
  return config => {
    const connector = factory(config);
    let setup: Promise<void> | undefined;
    const initialize = () => setup ??= Promise.resolve(connector.setup?.()).catch(error => {
      setup = undefined;
      throw error;
    });
    return {
      ...connector,
      setup: undefined,
      async getProvider(parameters) {
        if (!setup) {
          const chains = await config.storage?.getItem("walletConnect.requestedChains");
          if (!Array.isArray(chains) || !chains.length) return undefined;
          await initialize();
        }
        return connector.getProvider(parameters);
      },
      async connect(parameters) {
        await initialize();
        return connector.connect(parameters);
      },
    };
  };
}
