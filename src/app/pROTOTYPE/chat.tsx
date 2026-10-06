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

type Message = {
  id: string;
  text: string;
  time: string;
  sender: "me" | "them";
  read?: boolean;
};

const MOCK_PERSON = {
  name: "Amelia Johnson",
  username: "@ameliaj",
  initials: "AJ",
  online: true,
};

const INITIAL_MESSAGES: Message[] = [
  {
    id: "1",
    text: "Hey! I really liked what you said in the room earlier.",
    time: "9:41 AM",
    sender: "them",
  },
  {
    id: "2",
    text: "Thank you. I was actually thinking about that topic for a while.",
    time: "9:43 AM",
    sender: "me",
    read: true,
  },
  {
    id: "3",
    text: "It definitely got me thinking too.",
    time: "9:44 AM",
    sender: "them",
  },
  {
    id: "4",
    text: "We should probably continue that conversation.",
    time: "9:45 AM",
    sender: "them",
  },
  {
    id: "5",
    text: "Absolutely. There's a lot more to talk about.",
    time: "9:46 AM",
    sender: "me",
    read: true,
  },
  {
    id: "6",
    text: "Are you joining the room later today?",
    time: "9:48 AM",
    sender: "them",
  },
];

export default function ChatScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();

  const electricAzure = themes.electricAzure;

  const colors: ThemeColors =
    colorScheme === "dark" ? electricAzure.dark : electricAzure.light;

  const [messages, setMessages] = useState<Message[]>(INITIAL_MESSAGES);
  const [messageText, setMessageText] = useState("");
  const [isTyping, setIsTyping] = useState(false);

  const scrollViewRef = useRef<ScrollView>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({
        animated: false,
      });
    }, 80);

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

    const newMessage: Message = {
      id: Date.now().toString(),
      text: trimmed,
      time: formattedTime,
      sender: "me",
      read: true,
    };

    setMessages((current) => [...current, newMessage]);
    setMessageText("");
    setIsTyping(true);

    setTimeout(() => {
      setIsTyping(false);
    }, 1800);

    setTimeout(() => {
      const reply: Message = {
        id: `${Date.now()}-reply`,
        text: "That sounds good. Let's keep the conversation going.",
        time: new Date().toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
        }),
        sender: "them",
      };

      setMessages((current) => [...current, reply]);

      setTimeout(() => {
        scrollViewRef.current?.scrollToEnd({
          animated: true,
        });
      }, 100);
    }, 2000);

    setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({
        animated: true,
      });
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

          <TouchableOpacity activeOpacity={0.8} style={styles.headerIdentity}>
            <View
              style={[
                styles.avatar,
                {
                  backgroundColor: colors.primary,
                },
              ]}
            >
              <Text style={styles.avatarText}>{MOCK_PERSON.initials}</Text>

              {MOCK_PERSON.online && (
                <View
                  style={[
                    styles.onlineDot,
                    {
                      backgroundColor: colors.online,
                      borderColor: colors.surface,
                    },
                  ]}
                />
              )}
            </View>

            <View style={styles.headerTextContainer}>
              <View style={styles.nameRow}>
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={[
                    styles.personName,
                    {
                      color: colors.textPrimary,
                      maxWidth: width * 0.46,
                    },
                  ]}
                >
                  {MOCK_PERSON.name}
                </Text>

                <Ionicons
                  name="checkmark-circle"
                  size={16}
                  color={colors.primary}
                  style={styles.verifiedIcon}
                />
              </View>

              <Text
                numberOfLines={1}
                style={[
                  styles.statusText,
                  {
                    color: colors.online,
                  },
                ]}
              >
                {MOCK_PERSON.online ? "Online" : "Offline"}
              </Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.7}
            style={styles.headerButton}
            onPress={() => {
              // More conversation actions will be connected later.
            }}
          >
            <Ionicons
              name="ellipsis-horizontal"
              size={23}
              color={colors.textPrimary}
            />
          </TouchableOpacity>
        </View>

        {/* CONVERSATION */}
        <ScrollView
          ref={scrollViewRef}
          style={styles.messagesScroll}
          contentContainerStyle={styles.messagesContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => {
            scrollViewRef.current?.scrollToEnd({
              animated: false,
            });
          }}
        >
          <View style={styles.conversationIntro}>
            <View
              style={[
                styles.largeAvatar,
                {
                  backgroundColor: colors.primary,
                },
              ]}
            >
              <Text style={styles.largeAvatarText}>{MOCK_PERSON.initials}</Text>

              <View
                style={[
                  styles.largeOnlineDot,
                  {
                    backgroundColor: colors.online,
                    borderColor: colors.background,
                  },
                ]}
              />
            </View>

            <Text
              style={[
                styles.introName,
                {
                  color: colors.textPrimary,
                },
              ]}
            >
              {MOCK_PERSON.name}
            </Text>

            <Text
              style={[
                styles.introUsername,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              {MOCK_PERSON.username}
            </Text>

            <Text
              style={[
                styles.introDescription,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              You can now message each other directly.
            </Text>
          </View>

          <View
            style={[
              styles.dateSeparator,
              {
                backgroundColor: colors.divider,
              },
            ]}
          >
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
          </View>

          {messages.map((message) => {
            const isMine = message.sender === "me";

            return (
              <View
                key={message.id}
                style={[
                  styles.messageRow,
                  isMine ? styles.messageRowMine : styles.messageRowTheirs,
                ]}
              >
                {!isMine && (
                  <View
                    style={[
                      styles.smallAvatar,
                      {
                        backgroundColor: colors.primary,
                      },
                    ]}
                  >
                    <Text style={styles.smallAvatarText}>
                      {MOCK_PERSON.initials}
                    </Text>
                  </View>
                )}

                <View
                  style={[
                    styles.messageGroup,
                    isMine
                      ? styles.messageGroupMine
                      : styles.messageGroupTheirs,
                  ]}
                >
                  <View
                    style={[
                      styles.messageBubble,
                      {
                        backgroundColor: isMine
                          ? colors.primary
                          : colors.surface,
                        borderColor: isMine ? colors.primary : colors.divider,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.messageText,
                        {
                          color: isMine ? "#FFFFFF" : colors.textPrimary,
                        },
                      ]}
                    >
                      {message.text}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.messageMeta,
                      isMine && styles.messageMetaMine,
                    ]}
                  >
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

                    {isMine && (
                      <Ionicons
                        name="checkmark-done"
                        size={15}
                        color={colors.primary}
                      />
                    )}
                  </View>
                </View>
              </View>
            );
          })}

          {isTyping && (
            <View style={styles.typingRow}>
              <View
                style={[
                  styles.smallAvatar,
                  {
                    backgroundColor: colors.primary,
                  },
                ]}
              >
                <Text style={styles.smallAvatarText}>
                  {MOCK_PERSON.initials}
                </Text>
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

        {/* COMPOSER */}
        <View
          style={[
            styles.composerContainer,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.divider,
            },
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.7}
            style={styles.composerIconButton}
            onPress={() => {
              // Attachment picker will be connected later.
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
              styles.inputWrapper,
              {
                backgroundColor: colors.inputBackground,
                borderColor: colors.inputBorder,
              },
            ]}
          >
            <TextInput
              value={messageText}
              onChangeText={setMessageText}
              placeholder="Write a message..."
              placeholderTextColor={colors.disabledText}
              multiline
              maxLength={1000}
              style={[
                styles.messageInput,
                {
                  color: colors.textPrimary,
                },
              ]}
              textAlignVertical="center"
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
                size={22}
                color={colors.textSecondary}
              />
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            activeOpacity={0.8}
            style={[
              styles.sendButton,
              {
                backgroundColor: messageText.trim()
                  ? colors.primary
                  : colors.disabledBackground,
              },
            ]}
            onPress={sendMessage}
            disabled={!messageText.trim()}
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
    paddingHorizontal: 10,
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

  headerIdentity: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 4,
  },

  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },

  avatarText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },

  onlineDot: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },

  headerTextContainer: {
    flex: 1,
    marginLeft: 11,
  },

  nameRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  personName: {
    fontSize: 16,
    lineHeight: 20,
    fontWeight: "700",
    flexShrink: 1,
  },

  verifiedIcon: {
    marginLeft: 5,
  },

  statusText: {
    marginTop: 2,
    fontSize: 12,
    fontWeight: "500",
  },

  messagesScroll: {
    flex: 1,
  },

  messagesContent: {
    paddingHorizontal: 16,
    paddingTop: 20,
  },

  conversationIntro: {
    alignItems: "center",
    paddingTop: 4,
    paddingBottom: 24,
  },

  largeAvatar: {
    width: 70,
    height: 70,
    borderRadius: 35,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },

  largeAvatarText: {
    color: "#FFFFFF",
    fontSize: 23,
    fontWeight: "800",
  },

  largeOnlineDot: {
    position: "absolute",
    right: 2,
    bottom: 2,
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 3,
  },

  introName: {
    marginTop: 10,
    fontSize: 17,
    fontWeight: "700",
  },

  introUsername: {
    marginTop: 2,
    fontSize: 13,
  },

  introDescription: {
    marginTop: 8,
    fontSize: 12,
    textAlign: "center",
  },

  dateSeparator: {
    height: 1,
    marginVertical: 7,
    position: "relative",
  },

  dateText: {
    position: "absolute",
    alignSelf: "center",
    top: -9,
    paddingHorizontal: 12,
    fontSize: 11,
    fontWeight: "600",
  },

  messageRow: {
    width: "100%",
    flexDirection: "row",
    marginTop: 15,
  },

  messageRowMine: {
    justifyContent: "flex-end",
  },

  messageRowTheirs: {
    justifyContent: "flex-start",
  },

  smallAvatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 8,
    alignSelf: "flex-end",
  },

  smallAvatarText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "700",
  },

  messageGroup: {
    maxWidth: "78%",
  },

  messageGroupMine: {
    alignItems: "flex-end",
  },

  messageGroupTheirs: {
    alignItems: "flex-start",
  },

  messageBubble: {
    borderRadius: 19,
    borderWidth: 1,
    paddingHorizontal: 15,
    paddingVertical: 11,
  },

  messageText: {
    fontSize: 15,
    lineHeight: 21,
  },

  messageMeta: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 4,
    paddingHorizontal: 3,
    gap: 4,
  },

  messageMetaMine: {
    justifyContent: "flex-end",
  },

  messageTime: {
    fontSize: 10,
  },

  typingRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    marginTop: 15,
  },

  typingBubble: {
    minWidth: 58,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 13,
  },

  typingDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
  },

  bottomSpacing: {
    height: 10,
  },

  composerContainer: {
    minHeight: 68,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "flex-end",
    borderTopWidth: 1,
  },

  composerIconButton: {
    width: 40,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },

  inputWrapper: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    borderWidth: 1,
    borderRadius: 22,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 15,
    paddingRight: 5,
    marginHorizontal: 4,
  },

  messageInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 115,
    fontSize: 15,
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
