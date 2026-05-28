import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  BackHandler,
  Dimensions,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar as NativeStatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  ActivityIndicator,
  FlatList,
} from "react-native";

import { RelayDebugPanel } from "../components/RelayDebugPanel";
import { SectionCard } from "../components/SectionCard";
import {
  confirmPhoneOtp,
  requestPhoneOtp,
  type PhoneConfirmationResult,
} from "../services/firebase/FirebasePhoneAuthService";
import { logConcertNearbyDebug } from "../services/mesh/ConcertNearbyMeshModule";
import { getPlatformCapabilities } from "../services/platform/capabilities";
import { useAppState } from "../state/AppContext";
import type {
  ChatMessage,
  DeliveryState,
  DeviceContact,
  FriendProfile,
  TransportPeer,
} from "../types/domain";
import { formatTimeLabel, minutesAgo } from "../utils/date";
import {
  formatPhoneNumber,
  isLikelyPhoneNumber,
  normalizePhoneNumber,
  normalizePhoneNumberParts,
} from "../utils/phone";

type TabKey = "chats" | "discover";
type NewChatRow =
  | { kind: "manual"; phoneNumber: string }
  | { kind: "friend"; friend: FriendProfile }
  | { kind: "contact"; contact: DeviceContact }
  | { kind: "peer"; peer: TransportPeer };

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "chats", label: "Chats" },
  { key: "discover", label: "People" },
];

const androidTopInset =
  Platform.OS === "android" ? (NativeStatusBar.currentHeight ?? 0) : 0;

function getReceiptLabel(state: DeliveryState) {
  if (state === "read") {
    return "✓✓";
  }
  if (state === "delivered") {
    return "✓✓";
  }
  return "✓";
}

function getReceiptStyle(state: DeliveryState) {
  if (state === "read") {
    return styles.receiptRead;
  }
  if (state === "delivered") {
    return styles.receiptDelivered;
  }
  return styles.receiptSent;
}

function getChatStatusLabel(friend: FriendProfile) {
  if (friend.chatStatus === "accepted") {
    return "Available";
  }
  return "Invite";
}

function getConversationPreview(
  friend: FriendProfile,
  latest?: ChatMessage,
  currentUserId?: string,
) {
  if (latest) {
    return `${latest.senderId === currentUserId ? "You: " : ""}${latest.plaintextPreview}`;
  }
  return getChatStatusLabel(friend);
}

function getConversationSortBucket(friend: FriendProfile, unreadCount: number) {
  if (unreadCount > 0) {
    return 0;
  }
  return 4;
}

function getNearbyServiceLine(
  platformOs: string,
  transportConnectionState: string,
  nearbyPermissionState: string,
  relayServerUrl: string,
  transportError?: string,
) {
  if (transportConnectionState === "error") {
    return transportError
      ? `Delivery issue: ${transportError}`
      : "Delivery issue";
  }

  if (transportConnectionState === "connected") {
    if (nearbyPermissionState !== "granted") {
      return relayServerUrl.trim()
        ? "Internet relay is active. Nearby is off"
        : "Internet delivery is active. Nearby is off";
    }

    return platformOs === "ios"
      ? "Relay and internet assist are active"
      : "Nearby and internet assist are active";
  }

  if (transportConnectionState === "connecting") {
    return platformOs === "ios"
      ? "Trying relay and internet access"
      : "Trying nearby and internet access";
  }

  if (platformOs === "ios") {
    return relayServerUrl.trim()
      ? "Relay is ready to connect when the event session starts"
      : "Set a relay server URL for live iPhone-to-iPhone delivery";
  }

  if (nearbyPermissionState !== "granted") {
    return relayServerUrl.trim()
      ? "Internet relay is active. Grant location and nearby access for offline mesh"
      : "Internet delivery is active. Grant location and nearby access for offline mesh";
  }

  return "Nearby is active. Internet relay connects when reachable";
}

function getComposerPlaceholder(friend: FriendProfile) {
  if (friend.chatStatus === "accepted") {
    return `Message ${friend.displayName}`;
  }

  return "Accept to chat";
}

export function ConcertMeshApp() {
  const {
    state,
    bootstrapIdentity,
    searchContacts,
    startChatWithPhoneNumber,
    inviteContact,
    sendChatMessage,
    setSelectedChatFriend,
    setRelayServerUrl,
    requestNearbyAccess,
  } = useAppState();
  const [activeTab, setActiveTab] = useState<TabKey>("chats");
  const [showRelayDebug, setShowRelayDebug] = useState(false);
  const devTapCount = useRef(0);
  const devTapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleDevTap = useCallback(() => {
    devTapCount.current += 1;
    if (devTapTimer.current) clearTimeout(devTapTimer.current);
    if (devTapCount.current >= 5) {
      devTapCount.current = 0;
      setShowRelayDebug((v) => !v);
    } else {
      devTapTimer.current = setTimeout(() => { devTapCount.current = 0; }, 2000);
    }
  }, []);
  const [countryCode, setCountryCode] = useState("+91");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [profileName, setProfileName] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [phoneConfirmation, setPhoneConfirmation] =
    useState<PhoneConfirmationResult | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [draft, setDraft] = useState("");
  const [relayUrlDraft, setRelayUrlDraft] = useState(state.relayServerUrl);
  const [showNewChat, setShowNewChat] = useState(false);
  const [isLoadingContacts, setIsLoadingContacts] = useState(false);
  const [resolvingPhoneNumber, setResolvingPhoneNumber] = useState<string>();
  const [chatSearchQuery, setChatSearchQuery] = useState("");
  const [newChatSearchQuery, setNewChatSearchQuery] = useState("");
  const slideAnim = useRef(
    new Animated.Value(Dimensions.get("window").width),
  ).current;

  const closeNewChat = useCallback(() => {
    setShowNewChat(false);
    setNewChatSearchQuery("");
  }, []);

  const searchContactsRef = useRef(searchContacts);
  const lastContactQueryRef = useRef<string | undefined>(undefined);
  const contactSearchRequestRef = useRef(0);

  useEffect(() => {
    searchContactsRef.current = searchContacts;
  }, [searchContacts]);

  const handleStartChatWithPhoneNumber = useCallback(
    async (phone: string, displayName?: string) => {
      const normalizedPhoneNumber = normalizePhoneNumber(phone);
      logConcertNearbyDebug("[CONTACT-CHECK] press", {
        rawPhone: phone,
        displayName,
        normalizedPhoneNumber,
        isResolving: resolvingPhoneNumber,
        isLikelyPhoneNumber: isLikelyPhoneNumber(normalizedPhoneNumber),
      });
      if (!isLikelyPhoneNumber(normalizedPhoneNumber) || resolvingPhoneNumber) {
        logConcertNearbyDebug("[CONTACT-CHECK] ignored", {
          normalizedPhoneNumber,
          reason: resolvingPhoneNumber ? "already-resolving" : "invalid-phone",
        });
        return;
      }

      try {
        setResolvingPhoneNumber(normalizedPhoneNumber);
        logConcertNearbyDebug("[CONTACT-CHECK] resolving-start", {
          normalizedPhoneNumber,
          displayName,
        });
        const result = await startChatWithPhoneNumber(phone, displayName);
        logConcertNearbyDebug("[CONTACT-CHECK] resolving-result", {
          normalizedPhoneNumber,
          result,
        });
        if (result !== "invalid") {
          closeNewChat();
        }
      } catch (err) {
        logConcertNearbyDebug("[CONTACT-CHECK] resolving-error", {
          normalizedPhoneNumber,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        logConcertNearbyDebug("[CONTACT-CHECK] resolving-finish", {
          normalizedPhoneNumber,
        });
        setResolvingPhoneNumber(undefined);
      }
    },
    [closeNewChat, resolvingPhoneNumber, startChatWithPhoneNumber],
  );

  useEffect(() => {
    Animated.timing(slideAnim, {
      toValue: showNewChat ? 0 : Dimensions.get("window").width,
      duration: 300,
      useNativeDriver: true,
    }).start();

  }, [showNewChat, slideAnim]);

  useEffect(() => {
    if (!showNewChat) {
      return;
    }

    const query = newChatSearchQuery.trim();
    if (query.length < 2) {
      if (lastContactQueryRef.current !== "") {
        lastContactQueryRef.current = "";
        const requestId = contactSearchRequestRef.current + 1;
        contactSearchRequestRef.current = requestId;
        setIsLoadingContacts(false);
        searchContactsRef.current("").catch(() => undefined);
      }
      return;
    }

    const timer = setTimeout(() => {
      if (lastContactQueryRef.current === query) {
        return;
      }

      lastContactQueryRef.current = query;
      const requestId = contactSearchRequestRef.current + 1;
      contactSearchRequestRef.current = requestId;
      setIsLoadingContacts(true);
      searchContactsRef.current(query)
        .catch((err) => {
          console.error("Failed to search contacts:", err);
        })
        .finally(() => {
          if (contactSearchRequestRef.current === requestId) {
            setIsLoadingContacts(false);
          }
        });
    }, 180);

    return () => clearTimeout(timer);
  }, [newChatSearchQuery, showNewChat]);

  const [openedUnreadMarker, setOpenedUnreadMarker] = useState<{
    friendId: string;
    firstMessageId: string;
    count: number;
  }>();
  const capabilities = getPlatformCapabilities();

  useEffect(() => {
    setRelayUrlDraft(state.relayServerUrl);
  }, [state.relayServerUrl]);

  const conversationSummaries = useMemo(() => {
    if (!state.user) {
      return [];
    }

    const currentUserId = state.user.id;

    return state.friends
      .map((friend) => {
        const messages = state.messages.filter(
          (message) =>
            message.kind === "chat" &&
            ((message.senderId === currentUserId &&
              message.recipientIds.includes(friend.id)) ||
              (message.senderId === friend.id &&
                message.recipientIds.includes(currentUserId))),
        );
        const sorted = [...messages].sort(
          (left, right) =>
            new Date(right.createdAt).getTime() -
              new Date(left.createdAt).getTime() ||
            right.messageId.localeCompare(left.messageId),
        );
        const latest = sorted[0];
        const unreadCount = messages.filter(
          (message) => message.senderId === friend.id && message.unread,
        ).length;

        return {
          friend,
          latest,
          unreadCount,
          sortBucket: getConversationSortBucket(friend, unreadCount),
          sortTime: latest ? new Date(latest.createdAt).getTime() : 0,
        };
      })
      .sort((left, right) => {
        if (left.sortBucket !== right.sortBucket) {
          return left.sortBucket - right.sortBucket;
        }
        return right.sortTime - left.sortTime;
      });
  }, [state.friends, state.messages, state.user]);

  const selectedFriend =
    state.friends.find((friend) => friend.id === state.selectedChatFriendId) ??
    conversationSummaries.find(
      (item) => item.friend.id === state.selectedChatFriendId,
    )?.friend;

  useEffect(() => {
    if (Platform.OS !== "android" || !selectedFriend) {
      return;
    }

    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (showNewChat) {
          setShowNewChat(false);
          return true;
        }
        if (openedUnreadMarker || state.selectedChatFriendId) {
          setOpenedUnreadMarker(undefined);
          setSelectedChatFriend(undefined);
          return true;
        }
        return false;
      },
    );

    return () => {
      subscription.remove();
    };
  }, [
    selectedFriend,
    setSelectedChatFriend,
    showNewChat,
    openedUnreadMarker,
    state.selectedChatFriendId,
  ]);

  const selectedChatMessages = useMemo(() => {
    if (!state.user || !selectedFriend) {
      return [];
    }

    const currentUserId = state.user.id;
    return [...state.messages]
      .filter(
        (message) =>
          message.kind === "chat" &&
          ((message.senderId === currentUserId &&
            message.recipientIds.includes(selectedFriend.id)) ||
            (message.senderId === selectedFriend.id &&
              message.recipientIds.includes(currentUserId))),
      )
      .sort(
        (left, right) =>
          new Date(left.createdAt).getTime() -
            new Date(right.createdAt).getTime() ||
          left.messageId.localeCompare(right.messageId),
      );
  }, [selectedFriend, state.messages, state.user]);

  const matchedPeerIds = useMemo(
    () =>
      new Set(
        state.transportPeers.map((peer) => peer.phoneNumber).filter(Boolean),
      ),
    [state.transportPeers],
  );

  const newChatMatches = useMemo(() => {
    const query = newChatSearchQuery.trim().toLowerCase();
    const canShowDeviceContacts = query.length >= 2;

    const friendMatches = state.friends.filter((friend) => {
      if (!query) {
        return false;
      }
      return (
        friend.displayName.toLowerCase().includes(query) ||
        friend.phoneNumberDisplay.toLowerCase().includes(query) ||
        friend.phoneNumber.includes(query)
      );
    });

    const friendPhoneNumbers = new Set(
      friendMatches.map((friend) => friend.phoneNumber),
    );
    const contactMatches = state.contacts.filter((contact) => {
      if (friendPhoneNumbers.has(contact.phoneNumber)) {
        return false;
      }
      if (!canShowDeviceContacts) {
        return false;
      }
      return (
        contact.displayName.toLowerCase().includes(query) ||
        contact.phoneNumberDisplay.toLowerCase().includes(query) ||
        contact.phoneNumber.includes(query)
      );
    });

    const peerMatches = state.transportPeers.filter((peer) => {
      if (!peer.phoneNumber || friendPhoneNumbers.has(peer.phoneNumber)) {
        return false;
      }
      if (!query) {
        return false;
      }
      return (
        peer.alias.toLowerCase().includes(query) ||
        peer.phoneNumberDisplay?.toLowerCase().includes(query) ||
        peer.phoneNumber.includes(query)
      );
    });

    return {
      friendMatches,
      contactMatches,
      peerMatches,
      manualPhoneNumber: isLikelyPhoneNumber(normalizePhoneNumber(newChatSearchQuery))
        ? normalizePhoneNumber(newChatSearchQuery)
        : "",
    };
  }, [newChatSearchQuery, state.contacts, state.friends, state.transportPeers]);

  const newChatRows = useMemo(() => {
    const rows: NewChatRow[] = [];

    if (
      newChatMatches.manualPhoneNumber &&
      !newChatMatches.friendMatches.some(
        (friend) => friend.phoneNumber === newChatMatches.manualPhoneNumber,
      )
    ) {
      rows.push({ kind: "manual", phoneNumber: newChatMatches.manualPhoneNumber });
    }

    rows.push(
      ...newChatMatches.friendMatches.map((friend) => ({ kind: "friend" as const, friend })),
      ...newChatMatches.contactMatches.map((contact) => ({ kind: "contact" as const, contact })),
      ...newChatMatches.peerMatches.map((peer) => ({ kind: "peer" as const, peer })),
    );

    return rows;
  }, [newChatMatches]);

  const nearbyServiceLine = getNearbyServiceLine(
    Platform.OS,
    state.transportConnectionState,
    state.nearbyPermissionState,
    state.relayServerUrl,
    state.transportError,
  );

  async function openChat(friendId: string) {
    const currentUserId = state.user?.id;

    if (!currentUserId) {
      await setSelectedChatFriend(friendId);
      return;
    }

    const unreadMessages = [...state.messages]
      .filter(
        (message) =>
          message.kind === "chat" &&
          message.senderId === friendId &&
          message.unread &&
          ((message.senderId === currentUserId &&
            message.recipientIds.includes(friendId)) ||
            (message.senderId === friendId &&
              message.recipientIds.includes(currentUserId))),
      )
      .sort(
        (left, right) =>
          new Date(left.createdAt).getTime() -
            new Date(right.createdAt).getTime() ||
          left.messageId.localeCompare(right.messageId),
      );

    setOpenedUnreadMarker(
      unreadMessages.length > 0
        ? {
            friendId,
            firstMessageId: unreadMessages[0].messageId,
            count: unreadMessages.length,
          }
        : undefined,
    );

    await setSelectedChatFriend(friendId);
  }

  const newChatKeyExtractor = useCallback((item: NewChatRow) => {
    switch (item.kind) {
      case "manual":
        return `manual:${item.phoneNumber}`;
      case "friend":
        return `friend:${item.friend.id}`;
      case "contact":
        return `contact:${item.contact.id}`;
      case "peer":
        return `peer:${item.peer.id}`;
    }
  }, []);

  const renderNewChatRow = useCallback(
    ({ item }: { item: NewChatRow }) => {
      if (item.kind === "manual") {
        const isResolving = resolvingPhoneNumber === item.phoneNumber;
        return (
          <Pressable
            onPress={() => {
              logConcertNearbyDebug("[CONTACT-CHECK] manual-row-pressed", {
                phoneNumber: item.phoneNumber,
              });
              handleStartChatWithPhoneNumber(item.phoneNumber);
            }}
            disabled={isResolving}
            style={({ pressed }) => [
              styles.contactRow,
              (pressed || isResolving) && styles.buttonPressed,
            ]}
          >
            <View style={styles.avatar}>
              <Text style={styles.avatarLabel}>#</Text>
            </View>
            <View style={styles.friendMeta}>
              <Text style={styles.rowTitle}>{formatPhoneNumber(item.phoneNumber)}</Text>
            </View>
            {isResolving ? (
              <ActivityIndicator size="small" color="#667781" />
            ) : (
              <Text style={[styles.badge, styles.mutedBadge]}>Check</Text>
            )}
          </Pressable>
        );
      }

      if (item.kind === "friend") {
        const friend = item.friend;
        return (
          <Pressable
            onPress={async () => {
              await openChat(friend.id);
              closeNewChat();
            }}
            style={({ pressed }) => [
              styles.contactRow,
              pressed && styles.buttonPressed,
            ]}
          >
            <View style={styles.avatar}>
              <Text style={styles.avatarLabel}>
                {friend.displayName.slice(0, 1).toUpperCase()}
              </Text>
            </View>
            <View style={styles.friendMeta}>
              <Text style={styles.rowTitle}>{friend.displayName}</Text>
              <Text style={styles.rowMeta}>
                {friend.phoneNumberDisplay} · {getChatStatusLabel(friend)}
              </Text>
            </View>
            <Text
              style={[
                styles.badge,
                friend.chatStatus === "accepted" ? styles.goodBadge : styles.mutedBadge,
              ]}
            >
              {friend.chatStatus === "accepted" ? "Open" : "View"}
            </Text>
          </Pressable>
        );
      }

      if (item.kind === "contact") {
        const contact = item.contact;
        const isResolving = resolvingPhoneNumber === contact.phoneNumber;
        return (
          <Pressable
            onPress={() => {
              logConcertNearbyDebug("[CONTACT-CHECK] contact-row-pressed", {
                contactId: contact.id,
                displayName: contact.displayName,
                phoneNumber: contact.phoneNumber,
                matchStatus: contact.matchStatus,
                matchedFriendId: contact.matchedFriendId,
              });
              handleStartChatWithPhoneNumber(contact.phoneNumber, contact.displayName);
            }}
            disabled={isResolving}
            style={({ pressed }) => [
              styles.contactRow,
              (pressed || isResolving) && styles.buttonPressed,
            ]}
          >
            <View style={styles.avatar}>
              <Text style={styles.avatarLabel}>
                {contact.displayName.slice(0, 1).toUpperCase()}
              </Text>
            </View>
            <View style={styles.friendMeta}>
              <Text style={styles.rowTitle}>{contact.displayName}</Text>
              <Text style={styles.rowMeta}>{contact.phoneNumberDisplay}</Text>
            </View>
            {isResolving ? (
              <ActivityIndicator size="small" color="#667781" />
            ) : (
              <Text
                style={[
                  styles.badge,
                  matchedPeerIds.has(contact.phoneNumber)
                    ? styles.goodBadge
                    : styles.mutedBadge,
                ]}
              >
                Check
              </Text>
            )}
          </Pressable>
        );
      }

      const peer = item.peer;
      const peerPhoneNumber = normalizePhoneNumber(peer.phoneNumber ?? peer.alias);
      const isResolving = resolvingPhoneNumber === peerPhoneNumber;
      return (
        <Pressable
          onPress={() => {
            logConcertNearbyDebug("[CONTACT-CHECK] peer-row-pressed", {
              peerId: peer.id,
              alias: peer.alias,
              phoneNumber: peer.phoneNumber,
              normalizedPhoneNumber: peerPhoneNumber,
            });
            handleStartChatWithPhoneNumber(peer.phoneNumber ?? peer.alias, peer.alias);
          }}
          disabled={isResolving}
          style={({ pressed }) => [
            styles.contactRow,
            (pressed || isResolving) && styles.buttonPressed,
          ]}
        >
          <View style={styles.avatar}>
            <Text style={styles.avatarLabel}>+</Text>
          </View>
          <View style={styles.friendMeta}>
            <Text style={styles.rowTitle}>{peer.phoneNumberDisplay || peer.alias}</Text>
          </View>
          {isResolving ? (
            <ActivityIndicator size="small" color="#667781" />
          ) : (
            <Text style={[styles.badge, styles.goodBadge]}>Check</Text>
          )}
        </Pressable>
      );
    },
    [
      closeNewChat,
      handleStartChatWithPhoneNumber,
      matchedPeerIds,
      openChat,
      resolvingPhoneNumber,
    ],
  );

  if (!state.user) {
    const normalizedPhone = normalizePhoneNumberParts(countryCode, phoneNumber);

    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.hero}>
          <Text style={styles.kicker}>Concert mesh</Text>
          <Text style={styles.headline}>Get started</Text>
          <View style={styles.phoneRow}>
            <TextInput
              value={countryCode}
              onChangeText={setCountryCode}
              style={[styles.input, styles.countryCodeInput]}
              placeholder="+91"
              placeholderTextColor="#6F7E90"
              keyboardType="phone-pad"
            />
            <TextInput
              value={phoneNumber}
              onChangeText={setPhoneNumber}
              style={[styles.input, styles.phoneInput]}
              placeholder="98765 43210"
              placeholderTextColor="#6F7E90"
              keyboardType="phone-pad"
            />
          </View>
          <TextInput
            value={profileName}
            onChangeText={setProfileName}
            style={styles.input}
            placeholder="Your name"
            placeholderTextColor="#6F7E90"
          />
          {phoneConfirmation ? (
            <TextInput
              value={otpCode}
              onChangeText={setOtpCode}
              style={styles.input}
              placeholder="OTP code"
              placeholderTextColor="#6F7E90"
              keyboardType="number-pad"
            />
          ) : null}
          {authError ? <Text style={styles.authError}>{authError}</Text> : null}
          <Pressable
            onPress={async () => {
              if (!isLikelyPhoneNumber(normalizedPhone) || authBusy) {
                return;
              }

              setAuthBusy(true);
              setAuthError("");

              try {
                if (!phoneConfirmation) {
                  const confirmation = await requestPhoneOtp(normalizedPhone);
                  setPhoneConfirmation(confirmation);
                  setOtpCode("");
                } else {
                  await confirmPhoneOtp(phoneConfirmation, otpCode.trim());
                  bootstrapIdentity(normalizedPhone, profileName);
                }
              } catch (error) {
                setAuthError(
                  error instanceof Error
                    ? error.message
                    : "Unable to verify phone number.",
                );
              } finally {
                setAuthBusy(false);
              }
            }}
            style={({ pressed }) => [
              styles.primaryButton,
              (!isLikelyPhoneNumber(normalizedPhone) ||
                (phoneConfirmation ? otpCode.trim().length < 4 : false) ||
                authBusy) &&
                styles.disabledButton,
              pressed && styles.buttonPressed,
            ]}
            disabled={
              !isLikelyPhoneNumber(normalizedPhone) ||
              (phoneConfirmation ? otpCode.trim().length < 4 : false) ||
              authBusy
            }
          >
            <Text style={styles.primaryButtonLabel}>
              {phoneConfirmation ? "Verify and enter" : "Send code"}
            </Text>
          </Pressable>
          {phoneConfirmation ? (
            <Pressable
              onPress={() => {
                if (authBusy) {
                  return;
                }
                setPhoneConfirmation(null);
                setOtpCode("");
                setAuthError("");
              }}
              style={({ pressed }) => [
                styles.secondaryButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <Text style={styles.secondaryLabel}>Change number</Text>
            </Pressable>
          ) : null}
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.shell}>
        {activeTab === "chats" && selectedFriend ? (
          <View style={styles.chatScreen}>
            <View style={styles.chatCard}>
              <View style={styles.chatHeader}>
                <Pressable
                  onPress={() => {
                    setOpenedUnreadMarker(undefined);
                    setSelectedChatFriend(undefined);
                  }}
                  style={({ pressed }) => [
                    styles.backButton,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <Text style={styles.backButtonLabel}>‹</Text>
                </Pressable>
                <View style={styles.friendMeta}>
                  <Text style={styles.rowTitle}>
                    {selectedFriend.displayName}
                  </Text>
                  <Text style={styles.rowMeta}>
                    {selectedFriend.phoneNumberDisplay}
                  </Text>
                </View>
                <Text style={[styles.badge, styles.mutedBadge]}>
                  {getChatStatusLabel(selectedFriend)}
                </Text>
              </View>

              {selectedFriend.chatStatus !== "accepted" ? (
                <View style={styles.requestBanner}>
                  <Text style={styles.rowTitle}>
                    {getChatStatusLabel(selectedFriend)}
                  </Text>
                  {selectedFriend.chatStatus === "invitable-unregistered" ? (
                    <Pressable
                      onPress={() =>
                        inviteContact(
                          selectedFriend.phoneNumber,
                          selectedFriend.displayName,
                        )
                      }
                      style={({ pressed }) => [
                        styles.secondaryButton,
                        styles.inlineSecondary,
                        pressed && styles.buttonPressed,
                      ]}
                    >
                      <Text style={styles.secondaryLabel}>Send Invite</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              <ScrollView
                style={styles.chatThread}
                contentContainerStyle={styles.chatThreadContent}
                keyboardShouldPersistTaps="handled"
              >
                {selectedChatMessages.length === 0 ? (
                  <Text style={styles.emptyStateLabel}>No messages yet</Text>
                ) : (
                  selectedChatMessages.map((message) => {
                    const isMine = message.senderId === state.user?.id;
                    return (
                      <View key={message.messageId}>
                        {openedUnreadMarker?.friendId === selectedFriend.id &&
                        openedUnreadMarker.firstMessageId ===
                          message.messageId ? (
                          <View style={styles.unreadMarkerRow}>
                            <Text style={styles.unreadMarkerText}>
                              {openedUnreadMarker.count} unread{" "}
                              {openedUnreadMarker.count === 1
                                ? "message"
                                : "messages"}
                            </Text>
                          </View>
                        ) : null}
                        <View
                          style={[
                            styles.messageRow,
                            isMine && styles.messageRowMine,
                          ]}
                        >
                          <View
                            style={[
                              styles.messageBubble,
                              isMine && styles.messageBubbleMine,
                            ]}
                          >
                            <Text style={styles.messageText}>
                              {message.plaintextPreview}
                            </Text>
                            <View style={styles.messageFooter}>
                              <Text style={styles.messageMeta}>
                                {formatTimeLabel(message.createdAt)}
                              </Text>
                              {isMine ? (
                                <Text
                                  style={[
                                    styles.messageMeta,
                                    getReceiptStyle(message.deliveryState),
                                  ]}
                                >
                                  {getReceiptLabel(message.deliveryState)}
                                </Text>
                              ) : null}
                            </View>
                          </View>
                        </View>
                      </View>
                    );
                  })
                )}
              </ScrollView>

              <View style={styles.composeRow}>
                <TextInput
                  value={draft}
                  onChangeText={setDraft}
                  style={[styles.input, styles.composeInput]}
                  placeholder={getComposerPlaceholder(selectedFriend)}
                  placeholderTextColor="#6F7E90"
                  editable={selectedFriend.chatStatus === "accepted"}
                />
                <Pressable
                  onPress={async () => {
                    await sendChatMessage(selectedFriend.id, draft);
                    setDraft("");
                  }}
                  style={({ pressed }) => [
                    styles.primaryButton,
                    styles.composeButton,
                    (selectedFriend.chatStatus !== "accepted" ||
                      !draft.trim()) &&
                      styles.disabledButton,
                    pressed && styles.buttonPressed,
                  ]}
                  disabled={
                    selectedFriend.chatStatus !== "accepted" || !draft.trim()
                  }
                >
                  <Text style={styles.primaryButtonLabel}>Send</Text>
                </Pressable>
              </View>
            </View>
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.scrollContent}>
            <View style={styles.banner}>
              <Text style={styles.topBrand}>Concert Mesh</Text>
            </View>

            {activeTab === "chats" && nearbyServiceLine ? (
              <View
                style={[
                  styles.serviceLine,
                  state.transportConnectionState === "error"
                    ? styles.serviceLineError
                    : styles.serviceLineNeutral,
                ]}
              >
                <Text
                  style={[
                    styles.serviceLineText,
                    state.transportConnectionState === "error"
                      ? styles.serviceLineTextError
                      : styles.serviceLineTextNeutral,
                  ]}
                >
                  {nearbyServiceLine}
                </Text>
              </View>
            ) : null}

            {activeTab === "chats" ? (
              <>
                {!selectedFriend ? (
                  <>
                    <SectionCard title="Chats">
                      <View style={styles.chatToolbar}>
                        <View style={styles.searchShell}>
                          <TextInput
                            value={chatSearchQuery}
                            onChangeText={setChatSearchQuery}
                            style={styles.searchInput}
                            placeholder="Search chats or numbers"
                            placeholderTextColor="#7A8797"
                          />
                        </View>
                        <Pressable
                          onPress={() => setShowNewChat(true)}
                          style={({ pressed }) => [
                            styles.secondaryButton,
                            styles.toolbarButton,
                            pressed && styles.buttonPressed,
                          ]}
                        >
                          <Text style={styles.secondaryLabel}>New chat</Text>
                        </Pressable>
                      </View>

                      {conversationSummaries.length === 0 ? (
                        <Text style={styles.emptyStateLabel}>No chats yet</Text>
                      ) : (
                        conversationSummaries.map(
                          ({ friend, latest, unreadCount }) => (
                            <Pressable
                              key={friend.id}
                              onPress={() => openChat(friend.id)}
                              style={({ pressed }) => [
                                styles.inboxRow,
                                pressed && styles.buttonPressed,
                              ]}
                            >
                              <View style={styles.avatar}>
                                <Text style={styles.avatarLabel}>
                                  {friend.displayName.slice(0, 1).toUpperCase()}
                                </Text>
                              </View>
                              <View style={styles.inboxBody}>
                                <View style={styles.inboxHeadline}>
                                  <Text style={styles.rowTitle}>
                                    {friend.displayName}
                                  </Text>
                                  <Text style={styles.rowMeta}>
                                    {latest
                                      ? formatTimeLabel(latest.createdAt)
                                      : formatTimeLabel(friend.lastSeenAt)}
                                  </Text>
                                </View>
                                <View style={styles.inboxHeadline}>
                                  <Text
                                    style={[
                                      styles.rowMeta,
                                      unreadCount > 0 && styles.unreadPreview,
                                    ]}
                                    numberOfLines={1}
                                  >
                                    {getConversationPreview(
                                      friend,
                                      latest,
                                      state.user?.id,
                                    )}
                                  </Text>
                                  {unreadCount > 0 ? (
                                    <Text
                                      style={[styles.badge, styles.goodBadge]}
                                    >
                                      {unreadCount}
                                    </Text>
                                  ) : friend.chatStatus !== "accepted" ? (
                                    <Text
                                      style={[styles.badge, styles.mutedBadge]}
                                    >
                                      Invite
                                    </Text>
                                  ) : null}
                                </View>
                              </View>
                            </Pressable>
                          ),
                        )
                      )}
                    </SectionCard>
                  </>
                ) : null}
              </>
            ) : null}

            {activeTab === "discover" ? (
              <>
                <SectionCard title="Nearby">
                  <View style={styles.row}>
                    <View style={styles.friendMeta}>
                      <Text style={styles.rowTitle}>Nearby</Text>
                      <Text style={styles.rowMeta}>
                        {Platform.OS === "ios"
                          ? "Direct iPhone mesh is pending. Use relay mode for now."
                          : state.nearbyPermissionState === "granted"
                            ? "Nearby mesh and internet delivery are active."
                            : "Grant location and nearby access for offline mesh. Internet delivery still works."}
                      </Text>
                    </View>
                    {Platform.OS === "android" &&
                    state.nearbyPermissionState !== "granted" ? (
                      <Pressable
                        onPress={requestNearbyAccess}
                        style={({ pressed }) => [
                          styles.secondaryButton,
                          styles.inlineSecondary,
                          pressed && styles.buttonPressed,
                        ]}
                      >
                        <Text style={styles.secondaryLabel}>Grant access</Text>
                      </Pressable>
                    ) : (
                      <Text
                        style={[
                          styles.badge,
                          Platform.OS === "ios"
                            ? styles.mutedBadge
                            : styles.goodBadge,
                        ]}
                      >
                        {Platform.OS === "ios" ? "Relay-first" : "Always on"}
                      </Text>
                    )}
                  </View>
                </SectionCard>

                <SectionCard title="Nearby phones">
                  {state.transportPeers.length === 0 ? (
                    <Text style={styles.emptyStateLabel}>
                      {Platform.OS === "ios"
                        ? "No relay peers yet"
                        : "No nearby phones"}
                    </Text>
                  ) : (
                    state.transportPeers.map((peer) => {
                      const friend = state.friends.find(
                        (item) => item.id === peer.id,
                      );
                      return (
                        <View key={peer.id} style={styles.friendCard}>
                          <View style={styles.friendMeta}>
                            <Text style={styles.rowTitle}>
                              {peer.phoneNumberDisplay || peer.alias}
                            </Text>
                            <Text style={styles.rowMeta}>
                              In range over {peer.via} · seen{" "}
                              {minutesAgo(peer.lastSeenAt)}m ago
                            </Text>
                          </View>
                          {friend ? (
                            <Text
                              style={[
                                styles.badge,
                                friend.chatStatus === "accepted"
                                  ? styles.goodBadge
                                  : styles.mutedBadge,
                              ]}
                            >
                              {getChatStatusLabel(friend)}
                            </Text>
                          ) : (
                            <Pressable
                              onPress={() =>
                                inviteContact(peer.phoneNumber ?? peer.alias)
                              }
                              style={({ pressed }) => [
                                styles.secondaryButton,
                                pressed && styles.buttonPressed,
                              ]}
                            >
                              <Text style={styles.secondaryLabel}>Invite</Text>
                            </Pressable>
                          )}
                        </View>
                      );
                    })
                  )}
                </SectionCard>

                <SectionCard title="Internet assist">
                  <TextInput
                    value={relayUrlDraft}
                    onChangeText={setRelayUrlDraft}
                    style={styles.input}
                    placeholder="ws://192.168.x.x:8787/ws"
                    placeholderTextColor="#6F7E90"
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <Pressable
                    onPress={() => setRelayServerUrl(relayUrlDraft.trim())}
                    style={({ pressed }) => [
                      styles.secondaryButton,
                      pressed && styles.buttonPressed,
                    ]}
                  >
                    <Text style={styles.secondaryLabel}>Apply relay URL</Text>
                  </Pressable>
                </SectionCard>

                <SectionCard title="Device">
                  {capabilities.map((capability) => (
                    <View key={capability.kind} style={styles.row}>
                      <View style={styles.friendMeta}>
                        <Text style={styles.rowTitle}>{capability.label}</Text>
                      </View>
                      <Text
                        style={[
                          styles.badge,
                          capability.available
                            ? styles.goodBadge
                            : styles.mutedBadge,
                        ]}
                      >
                        {capability.available ? "Ready" : "Limited"}
                      </Text>
                    </View>
                  ))}
                </SectionCard>

              {showRelayDebug && <RelayDebugPanel />}
            </>
          ) : null}
          </ScrollView>
        )}

        <View style={styles.tabBar}>
          {TABS.map((tab) => (
            <Pressable
              key={tab.key}
              onPress={() => setActiveTab(tab.key)}
              style={({ pressed }) => [
                styles.tabButton,
                activeTab === tab.key && styles.tabButtonActive,
                pressed && styles.buttonPressed,
              ]}
            >
              <Text
                style={[
                  styles.tabLabel,
                  activeTab === tab.key && styles.tabLabelActive,
                ]}
              >
                {tab.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <Animated.View
        style={[
          styles.newChatPageOverlay,
          { transform: [{ translateX: slideAnim }] },
        ]}
      >
        <SafeAreaView style={styles.safeArea}>
          <View style={[styles.chatHeader, styles.newChatPageHeader]}>
            <Pressable
              onPress={() => setShowNewChat(false)}
              style={({ pressed }) => [
                styles.backButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <Text style={styles.backButtonLabel}>‹</Text>
            </Pressable>
            <View style={styles.friendMeta}>
              <Text style={styles.rowTitle}>New Chat</Text>
            </View>
          </View>

          <FlatList
            data={newChatRows}
            keyExtractor={newChatKeyExtractor}
            renderItem={renderNewChatRow}
            style={styles.newChatResults}
            contentContainerStyle={styles.newChatResultsContent}
            keyboardShouldPersistTaps="handled"
            initialNumToRender={12}
            maxToRenderPerBatch={12}
            windowSize={7}
            removeClippedSubviews={Platform.OS === "android"}
            ListHeaderComponent={
              <View style={styles.newChatListHeader}>
                <View style={styles.newChatSearchRow}>
                  <View style={styles.searchShell}>
                    <TextInput
                      value={newChatSearchQuery}
                      onChangeText={setNewChatSearchQuery}
                      style={styles.searchInput}
                      placeholder="Search contacts or numbers"
                      placeholderTextColor="#7A8797"
                    />
                  </View>
                </View>
                <View style={styles.newChatHeader}>
                  <View style={styles.newChatHeaderTitle}>
                    <Text style={styles.sectionEyebrow}>Contacts</Text>
                    {isLoadingContacts && (
                      <ActivityIndicator size="small" color="#667781" />
                    )}
                  </View>
                </View>
              </View>
            }
            ListEmptyComponent={
              <Text style={styles.emptyStateLabel}>
                {newChatSearchQuery.trim().length < 2
                  ? "Search by name or enter a phone number"
                  : isLoadingContacts
                    ? "Searching contacts..."
                    : "No matching contacts"}
              </Text>
            }
          />
        </SafeAreaView>
      </Animated.View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#0B141A",
    paddingTop: androidTopInset,
  },
  shell: {
    flex: 1,
    backgroundColor: "#0B141A",
  },
  scrollContent: {
    padding: 14,
    gap: 12,
    paddingBottom: 108,
  },
  hero: {
    flex: 1,
    padding: 24,
    justifyContent: "center",
    gap: 12,
    backgroundColor: "#0B141A",
  },
  banner: {
    paddingHorizontal: 4,
    paddingTop: 6,
    gap: 4,
  },
  topBrand: {
    color: "#25D366",
    fontSize: 28,
    lineHeight: 32,
    fontWeight: "800",
    letterSpacing: 0.2,
  },
  serviceLine: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
  },
  serviceLineNeutral: {
    backgroundColor: "#102027",
    borderColor: "#23404D",
  },
  serviceLineError: {
    backgroundColor: "#31171B",
    borderColor: "#6B3139",
  },
  serviceLineText: {
    fontSize: 13,
    fontWeight: "700",
    lineHeight: 18,
  },
  serviceLineTextNeutral: {
    color: "#A7D7EA",
  },
  serviceLineTextError: {
    color: "#FFB8C0",
  },
  chatScreen: {
    flex: 1,
    padding: 14,
    paddingBottom: 108,
  },
  chatCard: {
    flex: 1,
    backgroundColor: "#171B22",
    borderRadius: 16,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: "#22303A",
  },
  kicker: {
    color: "#25D366",
    fontSize: 12,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 1.6,
  },
  headline: {
    color: "#F3F7FB",
    fontSize: 28,
    lineHeight: 32,
    fontWeight: "800",
  },
  copy: {
    color: "#9AA8B7",
    fontSize: 15,
    lineHeight: 22,
  },
  authError: {
    color: "#FFB8C0",
    fontSize: 13,
    lineHeight: 18,
  },
  input: {
    minHeight: 50,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#22303A",
    backgroundColor: "#111B21",
    color: "#F3F7FB",
    paddingHorizontal: 16,
    fontSize: 15,
  },
  phoneRow: {
    flexDirection: "row",
    gap: 10,
  },
  countryCodeInput: {
    flex: 0.36,
  },
  phoneInput: {
    flex: 1,
  },
  primaryButton: {
    minHeight: 48,
    paddingHorizontal: 18,
    borderRadius: 12,
    backgroundColor: "#25D366",
    justifyContent: "center",
    alignItems: "center",
  },
  primaryButtonLabel: {
    color: "#04110B",
    fontSize: 15,
    fontWeight: "800",
  },
  secondaryButton: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#22303A",
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#121C22",
  },
  secondaryLabel: {
    color: "#D7E3EC",
    fontSize: 14,
    fontWeight: "700",
  },
  disabledButton: {
    opacity: 0.45,
  },
  inlinePrimary: {
    minWidth: 96,
  },
  inlineSecondary: {
    minWidth: 112,
  },
  toolbarButton: {
    minWidth: 96,
  },
  compactButton: {
    minHeight: 38,
    paddingHorizontal: 14,
  },
  buttonPressed: {
    opacity: 0.82,
  },
  chatToolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  searchShell: {
    flex: 1,
    borderRadius: 12,
    backgroundColor: "#111B21",
    borderWidth: 1,
    borderColor: "#22303A",
  },
  searchInput: {
    minHeight: 48,
    paddingHorizontal: 14,
    color: "#F3F7FB",
    fontSize: 14,
  },
  newChatPanel: {
    gap: 10,
    marginTop: 6,
    paddingTop: 2,
  },
  newChatHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  newChatHeaderTitle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  sectionEyebrow: {
    color: "#7FA1B6",
    fontSize: 12,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 1.1,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  inlineActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  rowTitle: {
    color: "#F3F7FB",
    fontSize: 16,
    fontWeight: "700",
  },
  rowMeta: {
    color: "#97A6B5",
    fontSize: 13,
    lineHeight: 18,
  },
  emptyStateLabel: {
    color: "#97A6B5",
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
    paddingVertical: 12,
  },
  unreadPreview: {
    color: "#DCE6EE",
    fontWeight: "700",
  },
  friendMeta: {
    flex: 1,
    gap: 2,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "#1D2A33",
    color: "#D3DFE8",
    fontSize: 12,
    fontWeight: "700",
    overflow: "hidden",
  },
  goodBadge: {
    backgroundColor: "#103D30",
    color: "#A6F4D4",
  },
  mutedBadge: {
    backgroundColor: "#1A252D",
    color: "#A1AFBC",
  },
  friendCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    borderRadius: 12,
    backgroundColor: "#111B21",
    borderWidth: 1,
    borderColor: "#1F2B33",
    padding: 12,
  },
  contactRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: 12,
    backgroundColor: "#111B21",
    borderWidth: 1,
    borderColor: "#1F2B33",
    padding: 12,
  },
  inboxRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#1A2831",
    paddingVertical: 12,
  },
  inboxBody: {
    flex: 1,
    gap: 6,
  },
  inboxHeadline: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: "#1F2C34",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarLabel: {
    color: "#DCE6EE",
    fontSize: 17,
    fontWeight: "800",
  },
  chatHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  backButton: {
    width: 34,
    height: 34,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  backButtonLabel: {
    color: "#D7E3EC",
    fontSize: 28,
    lineHeight: 28,
    fontWeight: "400",
  },
  requestBanner: {
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#22303A",
    backgroundColor: "#101A20",
    padding: 12,
  },
  chatThread: {
    flex: 1,
    minHeight: 0,
  },
  chatThreadContent: {
    gap: 10,
    paddingBottom: 8,
  },
  messageRow: {
    alignItems: "flex-start",
  },
  messageRowMine: {
    alignItems: "flex-end",
  },
  unreadMarkerRow: {
    alignItems: "center",
    paddingVertical: 6,
  },
  unreadMarkerText: {
    color: "#A6F4D4",
    fontSize: 12,
    fontWeight: "800",
    backgroundColor: "#103D30",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    overflow: "hidden",
  },
  messageBubble: {
    maxWidth: "84%",
    gap: 8,
    borderRadius: 14,
    backgroundColor: "#182229",
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  messageBubbleMine: {
    backgroundColor: "#134D37",
    borderBottomRightRadius: 6,
  },
  messageText: {
    color: "#F3F7FB",
    fontSize: 15,
    lineHeight: 21,
  },
  messageFooter: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
  messageMeta: {
    color: "#9AA8B7",
    fontSize: 12,
    fontWeight: "600",
  },
  receiptSent: {
    color: "#8C98A7",
  },
  receiptDelivered: {
    color: "#C1D3E4",
  },
  receiptRead: {
    color: "#7DD8FF",
  },
  composeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 2,
  },
  composeInput: {
    flex: 1,
  },
  composeButton: {
    minWidth: 84,
  },
  tabBar: {
    position: "absolute",
    left: 14,
    right: 14,
    bottom: 14,
    flexDirection: "row",
    gap: 8,
    padding: 8,
    borderRadius: 16,
    backgroundColor: "#101A20",
    borderWidth: 1,
    borderColor: "#22303A",
  },
  tabButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
  },
  tabButtonActive: {
    backgroundColor: "#25D366",
  },
  tabLabel: {
    color: "#A7B5C2",
    fontSize: 14,
    fontWeight: "800",
  },
  tabLabelActive: {
    color: "#04110B",
  },
  newChatPageOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "#0B141A",
    zIndex: 100,
  },
  newChatPageHeader: {
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 6,
  },
  newChatSearchRow: {
    paddingBottom: 10,
  },
  newChatListHeader: {
    backgroundColor: "#0B141A",
    gap: 2,
  },
  newChatResults: {
    flex: 1,
  },
  newChatResultsContent: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 108,
    gap: 12,
  },
});
