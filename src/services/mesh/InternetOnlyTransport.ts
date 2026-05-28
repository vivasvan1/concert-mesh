import type { MeshTransport, TransportRuntimeContext } from "./Transport";
import type { RelayEnvelope, TransportConnectionState, TransportPeer } from "../../types/domain";
import firestore from "@react-native-firebase/firestore";

export class InternetOnlyTransport implements MeshTransport {
  private envelopeListeners = new Set<(envelope: RelayEnvelope) => void>();
  private peerListeners = new Set<(peers: TransportPeer[]) => void>();
  private connectionListeners = new Set<(state: TransportConnectionState, error?: string) => void>();
  private unsubscribeMessages?: () => void;
  private context?: TransportRuntimeContext;

  async start(context: TransportRuntimeContext) {
    await this.stop();
    this.context = context;
    this.emitPeers();
    this.emitConnection("connected", "Firebase internet delivery is active.");
    this.unsubscribeMessages = firestore()
      .collection("messages")
      .where("recipientId", "==", context.user.id)
      .onSnapshot(
        (snapshot) => {
          for (const change of snapshot.docChanges()) {
            if (change.type !== "added") {
              continue;
            }

            const envelope = change.doc.data()?.envelope as RelayEnvelope | undefined;
            if (!envelope) {
              continue;
            }

            for (const listener of this.envelopeListeners) {
              listener(envelope);
            }
          }
        },
        () => {
          this.emitConnection("error", "Unable to listen for Firebase internet messages.");
        },
      );
  }

  async stop() {
    this.unsubscribeMessages?.();
    this.unsubscribeMessages = undefined;
    this.context = undefined;
    this.emitPeers();
    this.emitConnection("disconnected");
  }

  getPeers() {
    return [];
  }

  async send(envelope: RelayEnvelope) {
    if (!this.context) {
      throw new Error("Firebase internet delivery is not connected.");
    }

    const recipientIds = [...new Set(envelope.recipientIds.filter(Boolean))];
    if (recipientIds.length === 0) {
      return;
    }

    await Promise.all(
      recipientIds.map((recipientId) =>
        firestore().collection("messages").add({
          envelope,
          recipientId,
          createdAt: firestore.FieldValue.serverTimestamp(),
        }),
      ),
    );
  }

  onEnvelope(listener: (envelope: RelayEnvelope) => void) {
    this.envelopeListeners.add(listener);
    return () => {
      this.envelopeListeners.delete(listener);
    };
  }

  onPeersChanged(listener: (peers: TransportPeer[]) => void) {
    this.peerListeners.add(listener);
    listener([]);
    return () => {
      this.peerListeners.delete(listener);
    };
  }

  onConnectionStateChanged(listener: (state: TransportConnectionState, error?: string) => void) {
    this.connectionListeners.add(listener);
    listener(
      this.context ? "connected" : "disconnected",
      this.context ? "Firebase internet delivery is active." : undefined,
    );
    return () => {
      this.connectionListeners.delete(listener);
    };
  }

  private emitPeers() {
    for (const listener of this.peerListeners) {
      listener([]);
    }
  }

  private emitConnection(state: TransportConnectionState, error?: string) {
    for (const listener of this.connectionListeners) {
      listener(state, error);
    }
  }
}
