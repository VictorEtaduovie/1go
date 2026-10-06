import React, { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";

import { themes, type ThemeColors } from "@/theme/colors";

type RoomMessage = {
  id: string;
  name: string;
  username: string;
  initials: string;
  text: string;
  time: string;
  role?: "host" | "moderator";
  mine?: boolean;
};

const ROOM = {
  name: "Tech & Innovation",
  category: "Technology",
  description: "Ideas, products and the future of technology.",
  participants: 38,
  isLive: true,
};

const INITIAL_MESSAGES: RoomMessage[] = [
  {
    id: "1",
    name: "Daniel Morgan",
    username: "@danielm",
    initials: "DM",
    text: "What do you think will have the biggest impact on software development over the next few years?",
    time: "9:34 AM",
  },
  {
    id: "2",
    name: "Sophia Williams",
    username: "@sophiaw",
    initials: "SW",
    text: "I think AI-assisted development will become much more integrated into the normal workflow.",
    time: "9:35 AM",
  },
  {
    id: "3",
    name: "Marcus Reed",
    username: "@marcusreed",
    initials: "MR",
    text: "Agreed. But I think developers will still need strong fundamentals to validate what the tools produce.",
    time: "9:36 AM",
    role: "moderator",
  },
  {
    id: "4",
    name: "You",
    username: "@username",
    initials: "YO",
    text: "That balance between automation and understanding is going to be really important.",
    time: "9:37 AM",
    mine: true,
  },
  {
    id: "5",
    name: "Daniel Morgan",
    username: "@danielm",
    initials: "DM",
    text: "Exactly. The tools may change quickly, but the underlying problem-solving skills probably won't.",
    time: "9:38 AM",
  },
  {
    id: "6",
    name: "Amelia Johnson",
    username: "@ameliaj",
    initials: "AJ",
    text: "I'd also add that product thinking matters. Building something technically impressive isn't enough if it doesn't solve a real problem.",
    time: "9:40 AM",
  },
];

const PARTICIPANTS = [
  {
    name: "Marcus Reed",
    initials: "MR",
    role: "Host",
  },
  {
    name: "Daniel Morgan",
    initials: "DM",
    role: "Member",
  },
  {
    name: "Sophia Williams",
    initials: "SW",
    role: "Member",
  },
  {
    name: "Amelia Johnson",
    initials: "AJ",
    role: "Member",
  },
];

export default function RoomChatScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();

  const electricAzure = themes.electricAzure;
  const colors: ThemeColors =
    colorScheme === "dark" ? electricAzure.dark : electricAzure.light;

  const [messages, setMessages] = useState<RoomMessage[]>(INITIAL_MESSAGES);
  const [messageText, setMessageText] = useState("");
  const [showParticipants, setShowParticipants] = useState(false);
  const [isSomeoneTyping, setIsSomeoneTyping] = useState(false);

  const scrollViewRef = useRef<ScrollView>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated: false });
    }, 100);

    return () => clearTimeout(timer);
  }, []);

  const sendMessage = () => {
    const trimmed = messageText.trim();

    if (!trimmed) {
      return;
    }

    const now = new Date();

    const formattedTime = now.toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });

    const newMessage: RoomMessage = {
      id: `${Date.now()}`,
      name: "You",
      username: "@username",
      initials: "YO",
      text: trimmed,
      time: formattedTime,
      mine: true,
    };

    setMessages((current) => [...current, newMessage]);
    setMessageText("");
    setIsSomeoneTyping(true);

    setTimeout(() => {
      setIsSomeoneTyping(false);
    }, 1600);

    setTimeout(() => {
      const mockReply: RoomMessage = {
        id: `${Date.now()}-reply`,
        name: "Sophia Williams",
        username: "@sophiaw",
        initials: "SW",
        text: "That's an interesting point. I think a lot of people here would agree with that.",
        time: new Date().toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
        }),
      };

      setMessages((current) => [...current, mockReply]);

      setTimeout(() => {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      }, 100);
    }, 1800);

    setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }, 100);
  };

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[
        styles.safeArea,
        {
          backgroundColor: colors.background,
        },
      ]}
    >
      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {/* HEADER */}
        <View
          style={[
            styles.header,
            {
              backgroundColor: colors.surface,
              borderBottomColor: colors.divider,
            },
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => router.back()}
            style={styles.headerButton}
          >
            <Ionicons name="arrow-back" size={23} color={colors.textPrimary} />
          </TouchableOpacity>

          <View style={styles.headerCenter}>
            <View style={styles.roomIdentityRow}>
              <View
                style={[
                  styles.roomLogo,
                  {
                    backgroundColor: colors.primary,
                  },
                ]}
              >
                <Ionicons name="flash" size={19} color="#FFFFFF" />
              </View>

              <View style={styles.roomHeaderText}>
                <View style={styles.roomNameRow}>
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={[
                      styles.roomName,
                      {
                        color: colors.textPrimary,
                        maxWidth: width * 0.48,
                      },
                    ]}
                  >
                    {ROOM.name}
                  </Text>

                  <View
                    style={[
                      styles.livePill,
                      {
                        backgroundColor: colors.online,
                      },
                    ]}
                  >
                    <View style={styles.liveDot} />
                    <Text style={styles.liveText}>LIVE</Text>
                  </View>
                </View>

                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={[
                    styles.participantText,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  {ROOM.participants} people in this room
                </Text>
              </View>
            </View>
          </View>

          <TouchableOpacity
            activeOpacity={0.7}
            style={styles.headerButton}
            onPress={() => setShowParticipants((current) => !current)}
          >
            <Ionicons
              name="people-outline"
              size={22}
              color={colors.textPrimary}
            />
          </TouchableOpacity>
        </View>

        {/* ROOM INFO */}
        <View
          style={[
            styles.roomInfo,
            {
              backgroundColor: colors.surface,
              borderBottomColor: colors.divider,
            },
          ]}
        >
          <View style={styles.roomInfoText}>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[
                styles.topicLabel,
                {
                  color: colors.primary,
                },
              ]}
            >
              {ROOM.category}
            </Text>

            <Text
              numberOfLines={2}
              ellipsizeMode="tail"
              style={[
                styles.roomDescription,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              {ROOM.description}
            </Text>
          </View>

          <TouchableOpacity
            activeOpacity={0.7}
            style={styles.roomAction}
            onPress={() => {
              // Room options can be connected later.
            }}
          >
            <Ionicons
              name="ellipsis-horizontal"
              size={21}
              color={colors.textSecondary}
            />
          </TouchableOpacity>
        </View>

        {/* CHAT */}
        <ScrollView
          ref={scrollViewRef}
          style={styles.chatScroll}
          contentContainerStyle={styles.chatContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => {
            scrollViewRef.current?.scrollToEnd({ animated: false });
          }}
        >
          <View
            style={[
              styles.joinNotice,
              {
                backgroundColor:
                  colorScheme === "dark"
                    ? colors.disabledBackground
                    : colors.disabledBackground,
              },
            ]}
          >
            <Ionicons name="radio" size={15} color={colors.primary} />

            <Text
              style={[
                styles.joinNoticeText,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              You joined the room
            </Text>
          </View>

          <View style={styles.dateRow}>
            <View
              style={[
                styles.dateLine,
                {
                  backgroundColor: colors.divider,
                },
              ]}
            />

            <Text
              style={[
                styles.dateText,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              Today
            </Text>

            <View
              style={[
                styles.dateLine,
                {
                  backgroundColor: colors.divider,
                },
              ]}
            />
          </View>

          {messages.map((message) => (
            <View
              key={message.id}
              style={[
                styles.messageItem,
                message.mine && styles.messageItemMine,
              ]}
            >
              <View
                style={[
                  styles.memberAvatar,
                  {
                    backgroundColor: message.mine
                      ? colors.primary
                      : colors.accent,
                  },
                ]}
              >
                <Text style={styles.memberAvatarText}>{message.initials}</Text>
              </View>

              <View
                style={[
                  styles.messageBody,
                  {
                    maxWidth: width * 0.78,
                  },
                ]}
              >
                <View style={styles.memberHeader}>
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={[
                      styles.memberName,
                      {
                        color: colors.textPrimary,
                      },
                    ]}
                  >
                    {message.name}
                  </Text>

                  {message.role && (
                    <View
                      style={[
                        styles.roleBadge,
                        {
                          backgroundColor:
                            message.role === "host"
                              ? colors.primary
                              : colors.disabledBackground,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.roleText,
                          {
                            color:
                              message.role === "host"
                                ? "#FFFFFF"
                                : colors.textSecondary,
                          },
                        ]}
                      >
                        {message.role === "host" ? "Host" : "Moderator"}
                      </Text>
                    </View>
                  )}

                  <Text
                    style={[
                      styles.messageTime,
                      {
                        color: colors.textSecondary,
                      },
                    ]}
                  >
                    {message.time}
                  </Text>
                </View>

                <View
                  style={[
                    styles.messageBubble,
                    {
                      backgroundColor: message.mine
                        ? colors.primary
                        : colors.surface,
                      borderColor: message.mine
                        ? colors.primary
                        : colors.divider,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.messageText,
                      {
                        color: message.mine ? "#FFFFFF" : colors.textPrimary,
                      },
                    ]}
                  >
                    {message.text}
                  </Text>
                </View>
              </View>
            </View>
          ))}

          {isSomeoneTyping && (
            <View style={styles.typingRow}>
              <View
                style={[
                  styles.memberAvatar,
                  {
                    backgroundColor: colors.accent,
                  },
                ]}
              >
                <Text style={styles.memberAvatarText}>SW</Text>
              </View>

              <View
                style={[
                  styles.typingBubble,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.divider,
                  },
                ]}
              >
                <View
                  style={[
                    styles.typingDot,
                    {
                      backgroundColor: colors.textSecondary,
                    },
                  ]}
                />

                <View
                  style={[
                    styles.typingDot,
                    {
                      backgroundColor: colors.textSecondary,
                    },
                  ]}
                />

                <View
                  style={[
                    styles.typingDot,
                    {
                      backgroundColor: colors.textSecondary,
                    },
                  ]}
                />
              </View>
            </View>
          )}

          <View style={styles.bottomSpacing} />
        </ScrollView>

        {/* PARTICIPANTS PANEL */}
        {showParticipants && (
          <View
            style={[
              styles.participantsPanel,
              {
                backgroundColor: colors.surface,
                borderColor: colors.divider,
              },
            ]}
          >
            <View style={styles.participantsHeader}>
              <Text
                style={[
                  styles.participantsTitle,
                  {
                    color: colors.textPrimary,
                  },
                ]}
              >
                Participants
              </Text>

              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => setShowParticipants(false)}
              >
                <Ionicons name="close" size={21} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {PARTICIPANTS.map((participant) => (
              <View key={participant.name} style={styles.participantRow}>
                <View
                  style={[
                    styles.participantAvatar,
                    {
                      backgroundColor: colors.primary,
                    },
                  ]}
                >
                  <Text style={styles.participantAvatarText}>
                    {participant.initials}
                  </Text>
                </View>

                <View style={styles.participantIdentity}>
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={[
                      styles.participantName,
                      {
                        color: colors.textPrimary,
                      },
                    ]}
                  >
                    {participant.name}
                  </Text>

                  <Text
                    style={[
                      styles.participantRole,
                      {
                        color: colors.textSecondary,
                      },
                    ]}
                  >
                    {participant.role}
                  </Text>
                </View>

                <View
                  style={[
                    styles.participantStatus,
                    {
                      backgroundColor: colors.online,
                    },
                  ]}
                />
              </View>
            ))}

            <TouchableOpacity
              activeOpacity={0.8}
              style={[
                styles.viewAllButton,
                {
                  borderColor: colors.divider,
                },
              ]}
              onPress={() => {
                // Connect to a full participants screen later.
              }}
            >
              <Text
                style={[
                  styles.viewAllText,
                  {
                    color: colors.primary,
                  },
                ]}
              >
                View all participants
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* COMPOSER */}
        <View
          style={[
            styles.composer,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.divider,
            },
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.7}
            style={styles.composerButton}
            onPress={() => {
              // Attachments will be connected later.
            }}
          >
            <Ionicons
              name="add-circle-outline"
              size={25}
              color={colors.textSecondary}
            />
          </TouchableOpacity>

          <View
            style={[
              styles.inputContainer,
              {
                backgroundColor: colors.inputBackground,
                borderColor: colors.inputBorder,
              },
            ]}
          >
            <TextInput
              value={messageText}
              onChangeText={setMessageText}
              placeholder="Message the room..."
              placeholderTextColor={colors.disabledText}
              multiline
              maxLength={1000}
              textAlignVertical="center"
              style={[
                styles.input,
                {
                  color: colors.textPrimary,
                },
              ]}
            />

            <TouchableOpacity
              activeOpacity={0.7}
              style={styles.emojiButton}
              onPress={() => {
                setMessageText((current) => `${current} 😊`);
              }}
            >
              <Ionicons
                name="happy-outline"
                size={21}
                color={colors.textSecondary}
              />
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            activeOpacity={0.8}
            disabled={!messageText.trim()}
            onPress={sendMessage}
            style={[
              styles.sendButton,
              {
                backgroundColor: messageText.trim()
                  ? colors.primary
                  : colors.disabledBackground,
              },
            ]}
          >
            <Ionicons
              name="send"
              size={18}
              color={messageText.trim() ? "#FFFFFF" : colors.disabledText}
            />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },

  keyboardContainer: {
    flex: 1,
  },

  header: {
    minHeight: 68,
    paddingHorizontal: 9,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
  },

  headerButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
  },

  headerCenter: {
    flex: 1,
  },

  roomIdentityRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  roomLogo: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginHorizontal: 4,
  },

  roomHeaderText: {
    flex: 1,
    marginLeft: 9,
  },

  roomNameRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  roomName: {
    fontSize: 16,
    lineHeight: 20,
    fontWeight: "700",
    flexShrink: 1,
  },

  livePill: {
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 7,
    flexDirection: "row",
    alignItems: "center",
    marginLeft: 7,
  },

  liveDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#FFFFFF",
    marginRight: 4,
  },

  liveText: {
    color: "#FFFFFF",
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 0.3,
  },

  participantText: {
    marginTop: 2,
    fontSize: 11,
  },

  roomInfo: {
    minHeight: 66,
    paddingHorizontal: 17,
    paddingVertical: 11,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
  },

  roomInfoText: {
    flex: 1,
  },

  topicLabel: {
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },

  roomDescription: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 3,
  },

  roomAction: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 8,
  },

  chatScroll: {
    flex: 1,
  },

  chatContent: {
    paddingHorizontal: 15,
    paddingTop: 16,
  },

  joinNotice: {
    alignSelf: "center",
    minHeight: 32,
    borderRadius: 16,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
  },

  joinNoticeText: {
    fontSize: 11,
    fontWeight: "600",
    marginLeft: 6,
  },

  dateRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 18,
    marginBottom: 2,
  },

  dateLine: {
    flex: 1,
    height: 1,
  },

  dateText: {
    fontSize: 11,
    fontWeight: "600",
    marginHorizontal: 10,
  },

  messageItem: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginTop: 17,
  },

  messageItemMine: {
    opacity: 1,
  },

  memberAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 9,
    marginTop: 2,
  },

  memberAvatarText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "800",
  },

  messageBody: {
    flex: 1,
  },

  memberHeader: {
    minHeight: 19,
    flexDirection: "row",
    alignItems: "center",
  },

  memberName: {
    fontSize: 12,
    fontWeight: "700",
    flexShrink: 1,
  },

  roleBadge: {
    minHeight: 18,
    borderRadius: 9,
    paddingHorizontal: 6,
    justifyContent: "center",
    marginLeft: 6,
  },

  roleText: {
    fontSize: 8,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.25,
  },

  messageTime: {
    fontSize: 9,
    marginLeft: 7,
  },

  messageBubble: {
    alignSelf: "flex-start",
    borderWidth: 1,
    borderRadius: 16,
    borderTopLeftRadius: 5,
    paddingHorizontal: 13,
    paddingVertical: 10,
    marginTop: 4,
  },

  messageText: {
    fontSize: 14,
    lineHeight: 20,
  },

  typingRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 15,
  },

  typingBubble: {
    height: 36,
    minWidth: 58,
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },

  typingDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
  },

  bottomSpacing: {
    height: 12,
  },

  participantsPanel: {
    position: "absolute",
    top: 70,
    right: 10,
    width: 265,
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    zIndex: 10,
    elevation: 8,
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: {
      width: 0,
      height: 5,
    },
  },

  participantsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 9,
  },

  participantsTitle: {
    fontSize: 16,
    fontWeight: "700",
  },

  participantRow: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
  },

  participantAvatar: {
    width: 35,
    height: 35,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },

  participantAvatarText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "800",
  },

  participantIdentity: {
    flex: 1,
    marginLeft: 9,
  },

  participantName: {
    fontSize: 13,
    fontWeight: "600",
  },

  participantRole: {
    fontSize: 10,
    marginTop: 2,
  },

  participantStatus: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },

  viewAllButton: {
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },

  viewAllText: {
    fontSize: 12,
    fontWeight: "700",
  },

  composer: {
    minHeight: 68,
    paddingHorizontal: 9,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "flex-end",
    borderTopWidth: 1,
  },

  composerButton: {
    width: 40,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },

  inputContainer: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    borderRadius: 22,
    borderWidth: 1,
    paddingLeft: 14,
    paddingRight: 4,
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 4,
  },

  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 115,
    fontSize: 14,
    paddingTop: 10,
    paddingBottom: 10,
  },

  emojiButton: {
    width: 36,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },

  sendButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
});
