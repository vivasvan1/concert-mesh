import { requireOptionalNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

type ConnectionEvent = {
  state:
    | "disconnected"
    | "permission-required"
    | "connecting"
    | "connected"
    | "error";
  error?: string;
  statusCode?: number;
};

type PeersEvent = {
  peers: Array<{
    id: string;
    alias: string;
    lastSeenAt: string;
    via: "nearby";
  }>;
};

type EnvelopeEvent = {
  envelopeJson: string;
};

export type ConcertNearbyMeshNativeModule = {
  isAvailable(): boolean;
  debugLog(message: string): Promise<void>;
  startSession(eventId: string, userId: string, alias: string): Promise<void>;
  stopSession(): Promise<void>;
  sendEnvelope(envelopeJson: string): Promise<void>;
  startRelayService(): Promise<void>;
  stopRelayService(): Promise<void>;
  addListener(
    eventName: "onConnectionStateChanged",
    listener: (event: ConnectionEvent) => void,
  ): { remove(): void };
  addListener(
    eventName: "onPeersChanged",
    listener: (event: PeersEvent) => void,
  ): { remove(): void };
  addListener(
    eventName: "onEnvelope",
    listener: (event: EnvelopeEvent) => void,
  ): { remove(): void };
  addListener(
    eventName: "onRelayTick",
    listener: (event: Record<string, never>) => void,
  ): { remove(): void };
};

const nativeModule =
  Platform.OS === "android"
    ? requireOptionalNativeModule<ConcertNearbyMeshNativeModule>("ConcertNearbyMesh")
    : null;

export function getConcertNearbyMeshModule() {
  return nativeModule;
}

export function isConcertNearbyMeshAvailable() {
  return Boolean(nativeModule?.isAvailable());
}

export function logConcertNearbyDebug(message: string, details?: Record<string, unknown>) {
  const formattedDetails = details ? ` ${JSON.stringify(details)}` : "";
  const formattedMessage = `${message}${formattedDetails}`;

  if (Platform.OS === "android" && nativeModule?.isAvailable()) {
    nativeModule.debugLog(formattedMessage).catch(() => {
      console.log(`[ConcertNearbyMesh] ${formattedMessage}`);
    });
    return;
  }

  console.log(`[ConcertNearbyMesh] ${formattedMessage}`);
}
