import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  BackHandler,
  FlatList,
  Image,
  ImageStyle,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import * as Camera from "expo-camera";
import { CameraView } from "expo-camera";
import { useVideoPlayer, VideoView } from "expo-video";
import * as Clipboard from "expo-clipboard";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
} from "expo-audio";
import { File } from "expo-file-system";
import { Ionicons } from "@expo/vector-icons";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";

import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

type RoomData = Record<string, any>;
type ProfileData = Record<string, any>;

type CameraPhoto = {
  uri: string;
  width: number;
  height: number;
  mimeType: string;
};

type ChatMessage = {
  id: string;
  roomId: string;
  senderId: string;

  senderName: string;
  senderUsername: string | null;
  senderAvatar: string | null;

  messageType: string;
  messageBody: string | null;

  mediaPath: string | null;
  mediaUrl: string | null;

  createdAt: string;

  isOptimistic?: boolean;

  imageWidth?: number;
  imageHeight?: number;

  replyTo?: {
    id: string;
    senderName: string;
    messageBody: string;
    messageType: string;
  } | null;
  replyToId?: string | null;
  mentions?: {
    userId: string;
    username: string;
    name: string;
  }[];
  audioDuration?: number;
  videoDuration?: number;
};

type MentionMember = {
  userId: string;
  name: string;
  username: string;
  avatar: string | null;
};

const STORAGE_BUCKET = "room-media";
const PROFILE_MEDIA_BUCKET = "profile-media";
const PROFILE_MEDIA_SIGNED_SECONDS = 60 * 60;
const SIGNED_URL_SECONDS = 60 * 60;
const MAX_MESSAGES = 200;

const FALLBACK_ROOM_NAME = "Room";

const FALLBACK_AVATAR = require("@/assets/images/icon.png");

const EMOJI_SECTIONS = {
  Smileys: [
    "😀",
    "😃",
    "😄",
    "😁",
    "😆",
    "😅",
    "😂",
    "🤣",
    "😊",
    "😇",
    "🙂",
    "🙃",
    "😉",
    "😍",
    "🥰",
    "😘",
    "😋",
    "😛",
    "😜",
    "🤪",
    "🤨",
    "🤓",
    "😎",
    "🥳",
    "😏",
    "😒",
    "😞",
    "😔",
    "😟",
    "😕",
    "🙁",
    "😣",
    "😖",
    "😫",
    "😩",
    "🥺",
    "😢",
    "😭",
    "😤",
    "😠",
    "😡",
    "🤬",
    "🤯",
    "😳",
    "🥵",
    "🥶",
    "😱",
    "😨",
    "😰",
    "🤗",
    "🤔",
    "🤭",
    "🤫",
    "😶",
    "😐",
    "😑",
    "🙄",
    "😮",
    "😲",
    "🥱",
    "😴",
    "🤤",
    "🤢",
    "🤮",
    "🤧",
    "😷",
  ],

  Gestures: [
    "👍",
    "👎",
    "👌",
    "✌️",
    "🤞",
    "🤟",
    "🤘",
    "🤙",
    "👈",
    "👉",
    "👆",
    "👇",
    "☝️",
    "✋",
    "🤚",
    "🖐️",
    "🖖",
    "👏",
    "🙌",
    "🫶",
    "🙏",
    "🤝",
    "💪",
    "👊",
    "✊",
    "🤲",
    "👐",
    "💅",
    "👀",
    "👂",
    "👃",
    "🫂",
    "❤️",
    "🧡",
    "💛",
    "💚",
    "💙",
    "💜",
    "🖤",
    "🤍",
    "🤎",
    "💔",
    "💕",
    "💞",
    "💓",
    "💗",
    "💘",
    "💝",
  ],

  People: [
    "👋",
    "🙋",
    "🙋‍♂️",
    "🙋‍♀️",
    "💁",
    "💁‍♂️",
    "💁‍♀️",
    "🙆",
    "🙆‍♂️",
    "🙆‍♀️",
    "🙅",
    "🙅‍♂️",
    "🙅‍♀️",
    "🤷",
    "🤷‍♂️",
    "🤷‍♀️",
    "🤦",
    "🤦‍♂️",
    "🤦‍♀️",
    "🧘",
    "🧍",
    "🧎",
    "🚶",
    "🏃",
    "🕺",
    "💃",
    "👶",
    "🧒",
    "👦",
    "👧",
    "🧑",
    "👨",
    "👩",
    "🧔",
    "👴",
    "👵",
    "🤠",
    "🥸",
    "🤩",
    "🥹",
    "😈",
    "👿",
    "👹",
    "👺",
    "🤡",
    "💀",
    "☠️",
  ],

  Objects: [
    "🔥",
    "⭐",
    "🌟",
    "✨",
    "💫",
    "⚡",
    "💥",
    "🎉",
    "🎊",
    "🎈",
    "🎁",
    "🏆",
    "🥇",
    "🥈",
    "🥉",
    "🎯",
    "🚀",
    "💎",
    "💡",
    "📱",
    "💻",
    "⌚",
    "🎧",
    "🎵",
    "🎶",
    "📷",
    "📸",
    "🎬",
    "🎤",
    "🎮",
    "⚽",
    "🏀",
    "🏈",
    "⚾",
    "🎾",
    "🏐",
    "🥊",
    "🚗",
    "✈️",
    "🏠",
    "🌍",
    "☀️",
    "🌙",
    "☁️",
    "🌧️",
    "❄️",
    "☕",
    "🍕",
    "🍔",
    "🍟",
    "🍎",
    "🍌",
    "🍓",
    "🍉",
  ],
} as const;

type EmojiCategory = keyof typeof EMOJI_SECTIONS;

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function pickString(
  object: Record<string, any> | null | undefined,
  keys: string[],
  fallback = "",
): string {
  if (!object) {
    return fallback;
  }

  for (const key of keys) {
    const value = object[key];

    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return fallback;
}

function getProfileName(profile: ProfileData | undefined): string {
  return pickString(
    profile,
    ["display_name", "name", "username", "full_name", "first_name"],
    "User",
  );
}

function getProfileAvatar(profile: ProfileData | undefined): string | null {
  const avatar = pickString(
    profile,
    [
      "profile_photo_url",
      "avatar_url",
      "photo_url",
      "profile_photo",
      "profile_image",
      "image_url",
      "avatar",
    ],
    "",
  );

  return avatar || null;
}

function getProfileUsername(profile: ProfileData | undefined): string | null {
  const username = pickString(profile, ["username", "user_name", "handle"], "");

  return username ? username.replace(/^@+/, "") : null;
}

const MESSAGE_META_MARKER = "\u20631GO_META:";
const MESSAGE_META_SEPARATOR = "\u2063";

function encodeMessageBody(
  body: string,
  options?: {
    replyToId?: string | null;
    mentions?: {
      userId: string;
      username: string;
      name: string;
    }[];
  },
): string {
  const replyToId = options?.replyToId || null;
  const mentions = options?.mentions || [];

  if (!replyToId && !mentions.length) {
    return body;
  }

  const metadata = encodeURIComponent(
    JSON.stringify({
      replyToId,
      mentions,
    }),
  );

  return `${MESSAGE_META_MARKER}${metadata}${MESSAGE_META_SEPARATOR}${body}`;
}

function decodeMessageBody(value: string | null): {
  body: string | null;
  replyToId: string | null;
  mentions: {
    userId: string;
    username: string;
    name: string;
  }[];
} {
  if (typeof value !== "string") {
    return { body: null, replyToId: null, mentions: [] };
  }

  if (!value.startsWith(MESSAGE_META_MARKER)) {
    return { body: value, replyToId: null, mentions: [] };
  }

  const separatorIndex = value.indexOf(
    MESSAGE_META_SEPARATOR,
    MESSAGE_META_MARKER.length,
  );

  if (separatorIndex < 0) {
    return { body: value, replyToId: null, mentions: [] };
  }

  try {
    const encoded = value.slice(MESSAGE_META_MARKER.length, separatorIndex);
    const body = value.slice(separatorIndex + MESSAGE_META_SEPARATOR.length);
    const metadata = JSON.parse(decodeURIComponent(encoded));

    return {
      body,
      replyToId:
        typeof metadata?.replyToId === "string" ? metadata.replyToId : null,
      mentions: Array.isArray(metadata?.mentions) ? metadata.mentions : [],
    };
  } catch {
    return { body: value, replyToId: null, mentions: [] };
  }
}

function getDateSeparatorLabel(value: string): string {
  const date = new Date(value);
  const now = new Date();

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const dateKey = date.toDateString();
  const todayKey = now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  if (dateKey === todayKey) {
    return "Today";
  }

  if (dateKey === yesterday.toDateString()) {
    return "Yesterday";
  }

  return date.toLocaleDateString([], {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function getRoomName(room: RoomData | null): string {
  return pickString(
    room,
    ["name", "title", "room_name", "roomName", "display_name"],
    FALLBACK_ROOM_NAME,
  );
}

function getRoomDescription(room: RoomData | null): string {
  return pickString(room, ["description", "room_description", "summary"], "");
}

function getRoomImage(room: RoomData | null): string | null {
  const image = pickString(
    room,
    [
      "image_url",
      "image",
      "photo_url",
      "cover_url",
      "cover_image",
      "room_image",
    ],
    "",
  );

  return image || null;
}

function formatTime(value: string): string {
  try {
    return new Date(value).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function imageExtension(mimeType: string): string {
  const value = mimeType.toLowerCase();

  if (value.includes("png")) {
    return "png";
  }

  if (value.includes("webp")) {
    return "webp";
  }

  if (value.includes("heic")) {
    return "heic";
  }

  if (value.includes("heif")) {
    return "heif";
  }

  return "jpg";
}

function calculateImageFrame(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): {
  width: number;
  height: number;
} {
  if (!width || !height || width <= 0 || height <= 0) {
    return {
      width: Math.min(maxWidth, 300),
      height: Math.min(maxHeight, 220),
    };
  }

  const ratio = width / height;

  let frameWidth = maxWidth;

  let frameHeight = frameWidth / ratio;

  if (frameHeight > maxHeight) {
    frameHeight = maxHeight;

    frameWidth = frameHeight * ratio;
  }

  return {
    width: Math.max(1, frameWidth),
    height: Math.max(1, frameHeight),
  };
}

function isEmojiOnly(text: string | null): boolean {
  if (!text) {
    return false;
  }

  const value = text.trim();

  if (!value) {
    return false;
  }

  let found = false;

  for (const character of value) {
    const code = character.codePointAt(0);

    if (!code) {
      continue;
    }

    if (code === 0xfe0f || code === 0x200d) {
      continue;
    }

    if (code >= 0x1f3fb && code <= 0x1f3ff) {
      continue;
    }

    const emojiRange =
      (code >= 0x1f000 && code <= 0x1faff) ||
      (code >= 0x2600 && code <= 0x27ff);

    if (!emojiRange) {
      return false;
    }

    found = true;
  }

  return found;
}

function MentionedText({
  text,
  mentions,
  style,
  mentionColor,
}: {
  text: string;
  mentions?: { userId: string; username: string; name: string }[];
  style?: any;
  mentionColor: string;
}) {
  const known = new Map(
    (mentions || []).map((mention) => [
      mention.username.toLowerCase(),
      mention,
    ]),
  );

  const parts = text.split(/(@[A-Za-z0-9._-]+)/g);

  return (
    <Text style={style}>
      {parts.map((part, index) => {
        if (!part.startsWith("@")) {
          return <Text key={`${part}-${index}`}>{part}</Text>;
        }

        const username = part.slice(1).toLowerCase();
        const mention = known.get(username);

        return (
          <Text
            key={`${part}-${index}`}
            style={
              mention ? { color: mentionColor, fontWeight: "800" } : undefined
            }
          >
            {part}
          </Text>
        );
      })}
    </Text>
  );
}

function getMentionsForText(
  text: string,
  members: MentionMember[],
): { userId: string; username: string; name: string }[] {
  const usernameMap = new Map(
    members.map((member) => [member.username.toLowerCase(), member]),
  );

  const matches = text.match(/@([A-Za-z0-9._-]+)/g) || [];
  const seen = new Set<string>();

  return matches
    .map((value) => usernameMap.get(value.slice(1).toLowerCase()))
    .filter((member): member is MentionMember => Boolean(member))
    .filter((member) => {
      if (seen.has(member.userId)) {
        return false;
      }
      seen.add(member.userId);
      return true;
    })
    .map((member) => ({
      userId: member.userId,
      username: member.username,
      name: member.name,
    }));
}

function findActiveMention(text: string): string | null {
  const match = text.match(/(?:^|\s)@([A-Za-z0-9._-]*)$/);
  return match ? match[1] : null;
}

/* -------------------------------------------------------------------------- */
/* Animated emoji                                                             */
/* -------------------------------------------------------------------------- */

function AnimatedEmoji({ emoji }: { emoji: string }) {
  const scale = useRef(new Animated.Value(0.65)).current;

  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.spring(scale, {
        toValue: 1,
        useNativeDriver: true,
        damping: 12,
        stiffness: 200,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 160,
        useNativeDriver: true,
      }),
    ]).start();
  }, [opacity, scale]);

  return (
    <Animated.View
      style={[
        styles.emojiMessage,
        {
          transform: [
            {
              scale,
            },
          ],
          opacity,
        },
      ]}
    >
      <Text style={styles.largeEmoji}>{emoji}</Text>
    </Animated.View>
  );
}

function VideoMessageBubble({
  uri,
  isOwn,
  colors,
  width,
}: {
  uri: string;
  isOwn: boolean;
  colors: ThemeColors;
  width: number;
}) {
  const player = useVideoPlayer(uri);

  return (
    <View
      style={[
        styles.videoBubble,
        {
          width,
          backgroundColor: isOwn ? colors.primary : colors.surface,
          borderColor: isOwn ? colors.primary : colors.border,
        },
      ]}
    >
      <VideoView
        player={player}
        style={styles.videoMessageView}
        contentFit="contain"
      />
    </View>
  );
}

function AudioMessageBubble({
  uri,
  isOwn,
  colors,
  duration,
}: {
  uri: string;
  isOwn: boolean;
  colors: ThemeColors;
  duration?: number;
}) {
  const player = useAudioPlayer(uri || null, {
    updateInterval: 250,
    downloadFirst: true,
  });
  const status = useAudioPlayerStatus(player);

  const totalDuration = Math.max(0, status.duration || duration || 0);
  const currentTime = Math.min(
    Math.max(0, status.currentTime || 0),
    totalDuration || Number.MAX_SAFE_INTEGER,
  );

  const handlePress = () => {
    if (!uri) {
      return;
    }

    if (status.playing) {
      player.pause();
      return;
    }

    if (totalDuration > 0 && currentTime >= totalDuration - 0.25) {
      void player.seekTo(0);
    }

    player.play();
  };

  const formatSeconds = (value: number) => {
    const seconds = Math.max(0, Math.floor(value));
    const minutes = Math.floor(seconds / 60);
    const remaining = seconds % 60;
    return `${minutes}:${String(remaining).padStart(2, "0")}`;
  };

  const progress =
    totalDuration > 0 ? Math.min(1, currentTime / totalDuration) : 0;

  return (
    <TouchableOpacity
      activeOpacity={0.82}
      onPress={handlePress}
      disabled={!uri}
      style={[
        styles.audioBubble,
        {
          backgroundColor: isOwn ? colors.primary : colors.surface,
          borderColor: isOwn ? colors.primary : colors.border,
        },
      ]}
    >
      <View
        style={[
          styles.audioIconCircle,
          {
            backgroundColor: isOwn
              ? "rgba(255,255,255,0.18)"
              : "rgba(127,127,127,0.12)",
          },
        ]}
      >
        <Ionicons
          name={status.playing ? "pause" : "play"}
          size={16}
          color={isOwn ? "#FFFFFF" : colors.primary}
        />
      </View>

      <View style={styles.audioMeta}>
        <View style={styles.audioTitleRow}>
          <Text
            numberOfLines={1}
            style={[
              styles.audioTitle,
              { color: isOwn ? "#FFFFFF" : colors.textPrimary },
            ]}
          >
            Voice message
          </Text>
          <Text
            style={[
              styles.audioDuration,
              {
                color: isOwn ? "rgba(255,255,255,0.80)" : colors.textSecondary,
              },
            ]}
          >
            {formatSeconds(
              status.playing || currentTime > 0 ? currentTime : totalDuration,
            )}
          </Text>
        </View>

        <View
          style={[
            styles.audioProgressTrack,
            {
              backgroundColor: isOwn
                ? "rgba(255,255,255,0.25)"
                : colors.disabledBackground,
            },
          ]}
        >
          <View
            style={[
              styles.audioProgressFill,
              {
                width: `${Math.max(progress * 100, status.playing ? 4 : 0)}%`,
                backgroundColor: isOwn ? "#FFFFFF" : colors.primary,
              },
            ]}
          />
        </View>
      </View>
    </TouchableOpacity>
  );
}

/* -------------------------------------------------------------------------- */
/* Message bubble                                                             */
/* -------------------------------------------------------------------------- */

const MessageBubble = memo(function MessageBubble({
  item,
  isOwn,
  colors,
  screenWidth,
  onAvatarPress,
  onImagePress,
  onImageSize,
  onLongPress,
  onSwipeReply,
  reactions,
  dateLabel,
}: {
  item: ChatMessage;
  isOwn: boolean;
  colors: ThemeColors;
  screenWidth: number;
  onAvatarPress: (participantId: string) => void;
  onImagePress: (message: ChatMessage) => void;
  onImageSize: (messageId: string, width: number, height: number) => void;
  onLongPress: (message: ChatMessage) => void;
  onSwipeReply: (message: ChatMessage) => void;
  reactions: string[];
  dateLabel?: string;
}) {
  const emojiOnly =
    item.messageType === "text" && isEmojiOnly(item.messageBody);

  const imageMessage = item.messageType === "image";

  const gestureStartRef = useRef({ x: 0, y: 0 });
  const gestureTriggeredRef = useRef(false);

  const responderProps = useMemo(
    () => ({
      onStartShouldSetResponder: () => false,
      onMoveShouldSetResponder: (event: any) => {
        const dx = event.nativeEvent.pageX - gestureStartRef.current.x;
        const dy = event.nativeEvent.pageY - gestureStartRef.current.y;

        return dx < -12 && Math.abs(dx) > Math.abs(dy) * 1.2;
      },
      onResponderGrant: (event: any) => {
        gestureStartRef.current = {
          x: event.nativeEvent.pageX,
          y: event.nativeEvent.pageY,
        };
        gestureTriggeredRef.current = false;
      },
      onResponderMove: (event: any) => {
        const dx = event.nativeEvent.pageX - gestureStartRef.current.x;

        if (dx < -55 && !gestureTriggeredRef.current) {
          gestureTriggeredRef.current = true;
          onSwipeReply(item);
        }
      },
      onResponderRelease: () => {
        gestureTriggeredRef.current = false;
      },
      onResponderTerminate: () => {
        gestureTriggeredRef.current = false;
      },
    }),
    [item, onSwipeReply],
  );

  const replyReactionRow = reactions.length ? (
    <View style={styles.messageReactionSummary}>
      {reactions.map((reaction) => (
        <Text key={reaction} style={styles.messageReactionSummaryText}>
          {reaction}
        </Text>
      ))}
    </View>
  ) : null;

  const dateSeparator = dateLabel ? (
    <View style={styles.dateSeparatorRow}>
      <View
        style={[
          styles.dateSeparatorPill,
          { backgroundColor: colors.disabledBackground },
        ]}
      >
        <Text
          style={[styles.dateSeparatorText, { color: colors.textSecondary }]}
        >
          {dateLabel}
        </Text>
      </View>
    </View>
  ) : null;

  if (emojiOnly && item.messageBody) {
    return (
      <>
        {dateSeparator}
        <Pressable
          {...responderProps}
          onLongPress={() => onLongPress(item)}
          delayLongPress={450}
          style={[
            styles.messageRow,
            isOwn ? styles.messageRowOwn : styles.messageRowOther,
          ]}
        >
          {!isOwn ? (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => onAvatarPress(item.senderId)}
              style={styles.avatarButton}
            >
              {item.senderAvatar ? (
                <Image
                  source={{
                    uri: item.senderAvatar,
                    cache: "force-cache",
                  }}
                  style={styles.avatarImage}
                />
              ) : (
                <Image source={FALLBACK_AVATAR} style={styles.avatarImage} />
              )}
            </TouchableOpacity>
          ) : null}

          <View
            style={[styles.messageColumn, isOwn && styles.messageColumnOwn]}
          >
            {!isOwn ? (
              <View style={styles.senderMetaRow}>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.senderName,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  {item.senderName}
                </Text>
                {item.senderUsername ? (
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.senderUsername,
                      { color: colors.textSecondary },
                    ]}
                  >
                    @{item.senderUsername}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {item.replyTo ? (
              <View
                style={[
                  styles.replyPreviewEmoji,
                  {
                    backgroundColor: colors.disabledBackground,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.replyPreviewName,
                    {
                      color: colors.primary,
                    },
                  ]}
                >
                  {item.replyTo.senderName}
                </Text>

                <Text
                  numberOfLines={1}
                  style={[
                    styles.replyPreviewBody,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  {item.replyTo.messageBody}
                </Text>
              </View>
            ) : null}

            <AnimatedEmoji emoji={item.messageBody} />

            <Text
              style={[
                styles.messageTime,
                {
                  color: colors.textSecondary,
                  alignSelf: isOwn ? "flex-end" : "flex-start",
                },
              ]}
            >
              {formatTime(item.createdAt)}
            </Text>
          </View>
          {replyReactionRow}
        </Pressable>
      </>
    );
  }

  const imageFrame = calculateImageFrame(
    item.imageWidth || 0,
    item.imageHeight || 0,
    Math.min(screenWidth * 0.72, 300),
    420,
  );

  return (
    <>
      {dateSeparator}
      <Pressable
        {...responderProps}
        onLongPress={() => onLongPress(item)}
        delayLongPress={450}
        style={[
          styles.messageRow,
          isOwn ? styles.messageRowOwn : styles.messageRowOther,
        ]}
      >
        {!isOwn ? (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => onAvatarPress(item.senderId)}
            style={styles.avatarButton}
          >
            {item.senderAvatar ? (
              <Image
                source={{
                  uri: item.senderAvatar,
                  cache: "force-cache",
                }}
                style={styles.avatarImage}
              />
            ) : (
              <Image source={FALLBACK_AVATAR} style={styles.avatarImage} />
            )}
          </TouchableOpacity>
        ) : null}

        <View style={[styles.messageColumn, isOwn && styles.messageColumnOwn]}>
          {!isOwn ? (
            <Text
              numberOfLines={1}
              style={[
                styles.senderName,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              {item.senderName}
            </Text>
          ) : null}

          {item.messageType === "audio" ? (
            item.mediaUrl ? (
              <AudioMessageBubble
                uri={item.mediaUrl}
                isOwn={isOwn}
                colors={colors}
                duration={item.audioDuration}
              />
            ) : (
              <View
                style={[
                  styles.audioBubble,
                  {
                    backgroundColor: isOwn ? colors.primary : colors.surface,
                    borderColor: isOwn ? colors.primary : colors.border,
                  },
                ]}
              >
                <View
                  style={[
                    styles.audioIconCircle,
                    {
                      backgroundColor: isOwn
                        ? "rgba(255,255,255,0.18)"
                        : "rgba(127,127,127,0.12)",
                    },
                  ]}
                >
                  <ActivityIndicator
                    size="small"
                    color={isOwn ? "#FFFFFF" : colors.primary}
                  />
                </View>
                <View style={styles.audioMeta}>
                  <Text
                    style={[
                      styles.audioTitle,
                      { color: isOwn ? "#FFFFFF" : colors.textPrimary },
                    ]}
                  >
                    Loading voice message…
                  </Text>
                </View>
              </View>
            )
          ) : item.messageType === "video" ? (
            item.mediaUrl ? (
              <VideoMessageBubble
                uri={item.mediaUrl}
                isOwn={isOwn}
                colors={colors}
                width={Math.min(screenWidth * 0.72, 300)}
              />
            ) : (
              <View
                style={[
                  styles.videoPlaceholder,
                  {
                    width: Math.min(screenWidth * 0.72, 300),
                    height: 190,
                    backgroundColor: colors.disabledBackground,
                    borderColor: colors.border,
                  },
                ]}
              >
                <ActivityIndicator size="small" color={colors.textSecondary} />
              </View>
            )
          ) : imageMessage ? (
            <TouchableOpacity
              activeOpacity={0.92}
              disabled={!item.mediaUrl}
              onPress={() => onImagePress(item)}
              onLongPress={() => onLongPress(item)}
              delayLongPress={450}
              style={[
                styles.imageBubble,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  width: imageFrame.width,
                },
                isOwn && styles.imageBubbleOwn,
              ]}
            >
              {item.replyTo ? (
                <View
                  style={[
                    styles.replyPreviewInImageBubble,
                    {
                      backgroundColor: isOwn
                        ? "rgba(255,255,255,0.12)"
                        : "rgba(16,24,40,0.08)",
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.replyPreviewName,
                      {
                        color: isOwn ? "#FFFFFF" : colors.primary,
                      },
                    ]}
                  >
                    {item.replyTo.senderName}
                  </Text>

                  <Text
                    numberOfLines={1}
                    style={[
                      styles.replyPreviewBody,
                      {
                        color: isOwn
                          ? "rgba(255,255,255,0.84)"
                          : colors.textSecondary,
                      },
                    ]}
                  >
                    {item.replyTo.messageBody}
                  </Text>
                </View>
              ) : null}

              {item.mediaUrl ? (
                <Image
                  source={{
                    uri: item.mediaUrl,
                    cache: "force-cache",
                  }}
                  style={[
                    styles.messageImage,
                    {
                      width: imageFrame.width,
                      height: imageFrame.height,
                    },
                  ]}
                  resizeMode="contain"
                  fadeDuration={0}
                  onLoad={(event) => {
                    const source = event.nativeEvent.source;

                    if (source && source.width > 0 && source.height > 0) {
                      onImageSize(item.id, source.width, source.height);
                    }
                  }}
                />
              ) : (
                <View
                  style={[
                    styles.imagePlaceholder,
                    {
                      width: imageFrame.width,
                      height: imageFrame.height,
                      backgroundColor: colors.disabledBackground,
                    },
                  ]}
                >
                  <ActivityIndicator
                    size="small"
                    color={colors.textSecondary}
                  />
                </View>
              )}

              {item.messageBody ? (
                <MentionedText
                  text={item.messageBody}
                  mentions={item.mentions}
                  mentionColor={colors.primary}
                  style={[
                    styles.imageCaption,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                />
              ) : null}
            </TouchableOpacity>
          ) : (
            <View
              style={[
                styles.textBubble,
                {
                  backgroundColor: isOwn ? colors.primary : colors.surface,
                  borderColor: isOwn ? colors.primary : colors.border,
                },
                isOwn ? styles.textBubbleOwn : styles.textBubbleOther,
              ]}
            >
              {item.replyTo ? (
                <View
                  style={[
                    styles.replyPreviewInBubble,
                    {
                      backgroundColor: isOwn
                        ? "rgba(255,255,255,0.12)"
                        : colors.disabledBackground,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.replyPreviewName,
                      {
                        color: isOwn ? "#FFFFFF" : colors.primary,
                      },
                    ]}
                  >
                    {item.replyTo.senderName}
                  </Text>

                  <Text
                    numberOfLines={1}
                    style={[
                      styles.replyPreviewBody,
                      {
                        color: isOwn
                          ? "rgba(255,255,255,0.84)"
                          : colors.textSecondary,
                      },
                    ]}
                  >
                    {item.replyTo.messageBody}
                  </Text>
                </View>
              ) : null}

              <MentionedText
                text={item.messageBody || ""}
                mentions={item.mentions}
                mentionColor={isOwn ? "#BFDBFE" : colors.primary}
                style={[
                  styles.messageText,
                  {
                    color: isOwn ? "#FFFFFF" : colors.textPrimary,
                  },
                ]}
              />
            </View>
          )}

          <Text
            style={[
              styles.messageTime,
              {
                color: colors.textSecondary,
                alignSelf: isOwn ? "flex-end" : "flex-start",
              },
            ]}
          >
            {formatTime(item.createdAt)}
            {item.isOptimistic ? " • Sending..." : ""}
          </Text>
          {replyReactionRow}
        </View>
      </Pressable>
    </>
  );
});

/* -------------------------------------------------------------------------- */
/* Main screen                                                                */
/* -------------------------------------------------------------------------- */

export default function RoomChatScreen() {
  const router = useRouter();

  const params = useLocalSearchParams<{
    id?: string | string[];
  }>();

  const colorScheme = useColorScheme();

  const insets = useSafeAreaInsets();

  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  const roomId = Array.isArray(params.id)
    ? params.id[0] || ""
    : params.id || "";

  const [, requestCameraPermission] = Camera.useCameraPermissions();
  const [, requestMicrophonePermission] = Camera.useMicrophonePermissions();

  const userIdRef = useRef<string | null>(null);

  const channelRef = useRef<any>(null);

  const listRef = useRef<FlatList<ChatMessage> | null>(null);
  const initialScrollDoneRef = useRef(false);
  const isNearBottomRef = useRef(true);

  const mountedRef = useRef(true);

  const profileCacheRef = useRef<Record<string, ProfileData>>({});

  const [room, setRoom] = useState<RoomData | null>(null);

  const [roomName, setRoomName] = useState(FALLBACK_ROOM_NAME);

  const [roomDescription, setRoomDescription] = useState("");

  const [roomImage, setRoomImage] = useState<string | null>(null);

  const [participantCount, setParticipantCount] = useState(0);

  const [isMember, setIsMember] = useState<boolean | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [loading, setLoading] = useState(true);

  const [errorMessage, setErrorMessage] = useState("");

  const [messageText, setMessageText] = useState("");

  const [sending, setSending] = useState(false);

  const [uploadingImage, setUploadingImage] = useState(false);

  const [showMenu, setShowMenu] = useState(false);

  const [showSearch, setShowSearch] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");

  const [searchIndex, setSearchIndex] = useState(0);

  const [searchFeedback, setSearchFeedback] = useState("");

  const [showEmojiPicker, setShowEmojiPicker] = useState(false);

  const [emojiCategory, setEmojiCategory] = useState<EmojiCategory>("Smileys");

  const [cameraPhoto, setCameraPhoto] = useState<CameraPhoto | null>(null);

  const [cameraCaption, setCameraCaption] = useState("");

  const [showCameraPreview, setShowCameraPreview] = useState(false);
  const [showCameraCapture, setShowCameraCapture] = useState(false);
  const [cameraCaptureMode, setCameraCaptureMode] = useState<
    "picture" | "video"
  >("picture");
  const [cameraFacing, setCameraFacing] = useState<"back" | "front">("back");
  const [cameraReady, setCameraReady] = useState(false);
  const [videoRecording, setVideoRecording] = useState(false);
  const [videoRecordingSeconds, setVideoRecordingSeconds] = useState(0);
  const [videoSending, setVideoSending] = useState(false);
  const cameraRef = useRef<any>(null);
  const videoStartedAtRef = useRef<number | null>(null);
  const discardVideoRef = useRef(false);

  const [viewerUrl, setViewerUrl] = useState<string | null>(null);

  const [selectedMessage, setSelectedMessage] = useState<ChatMessage | null>(
    null,
  );

  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);

  const [replyingTo, setReplyingTo] = useState<{
    id: string;
    senderName: string;
    messageBody: string;
    messageType: string;
  } | null>(null);

  const [mentionMembers, setMentionMembers] = useState<MentionMember[]>([]);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const recordingStartedAtRef = useRef<number | null>(null);
  const [messageReactions, setMessageReactions] = useState<
    Record<string, string[]>
  >({});
  const [floatingDateLabel, setFloatingDateLabel] = useState("");
  const [showFloatingDate, setShowFloatingDate] = useState(false);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const floatingDateTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [showPlayChat, setShowPlayChat] = useState(false);
  const [playIndex, setPlayIndex] = useState(0);
  const playTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [callRequestVisible, setCallRequestVisible] = useState(false);
  const [incomingCallRequest, setIncomingCallRequest] = useState<{
    id: string;
    requesterId: string;
    requesterName: string;
    callType: "voice" | "phone" | "video";
  } | null>(null);

  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  useEffect(() => {
    if (!recording) {
      setRecordingSeconds(0);
      return;
    }

    const startedAt = recordingStartedAtRef.current || Date.now();

    const timer = setInterval(() => {
      setRecordingSeconds(
        Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
      );
    }, 500);

    return () => clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    if (!videoRecording) {
      setVideoRecordingSeconds(0);
      return;
    }

    const startedAt = videoStartedAtRef.current || Date.now();

    const timer = setInterval(() => {
      setVideoRecordingSeconds(
        Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
      );
    }, 500);

    return () => clearInterval(timer);
  }, [videoRecording]);

  useEffect(() => {
    return () => {
      if (floatingDateTimeoutRef.current) {
        clearTimeout(floatingDateTimeoutRef.current);
      }

      if (playTimerRef.current) {
        clearInterval(playTimerRef.current);
      }
    };
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Current user                                                             */
  /* ------------------------------------------------------------------------ */

  const getCurrentUser = useCallback(async () => {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error) {
      throw error;
    }

    if (!user) {
      throw new Error("You are not signed in.");
    }

    return user.id;
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Profiles                                                                  */
  /* ------------------------------------------------------------------------ */

  const loadProfiles = useCallback(async (ids: string[]) => {
    const uniqueIds = [...new Set(ids.filter(Boolean))];

    const missingIds = uniqueIds.filter((id) => !profileCacheRef.current[id]);

    if (!missingIds.length) {
      return;
    }

    const { data, error } = await supabase
      .from("profiles")
      .select("*")
      .in("id", missingIds);

    if (error) {
      console.warn("Failed to load profiles:", error.message);
      return;
    }

    const nextProfiles = {
      ...profileCacheRef.current,
    };

    for (const profile of data || []) {
      if (profile?.id) {
        nextProfiles[String(profile.id)] = profile;
      }
    }

    profileCacheRef.current = nextProfiles;
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Media URL                                                                 */
  /* ------------------------------------------------------------------------ */

  const createMediaUrl = useCallback(
    async (mediaPath: string | null, warmImage = true) => {
      if (!mediaPath) {
        return null;
      }

      if (/^https?:\/\//i.test(mediaPath)) {
        return mediaPath;
      }

      const { data, error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .createSignedUrl(mediaPath, SIGNED_URL_SECONDS);

      if (error || !data?.signedUrl) {
        console.warn(
          "Unable to create signed URL:",
          error?.message || mediaPath,
        );

        return null;
      }

      /*
       * Warm the native image cache in
       * the background. This does not block
       * room rendering.
       */
      if (warmImage) {
        void Image.prefetch(data.signedUrl).catch(() => undefined);
      }

      return data.signedUrl;
    },
    [],
  );

  const hydrateProfileAvatars = useCallback(async (ids: string[]) => {
    const uniqueIds = [...new Set(ids.filter(Boolean))];

    if (!uniqueIds.length) {
      return;
    }

    await Promise.all(
      uniqueIds.map(async (id) => {
        const profile = profileCacheRef.current[id];

        if (!profile) {
          return;
        }

        const rawAvatar = getProfileAvatar(profile);

        if (!rawAvatar) {
          return;
        }

        if (/^https?:\/\//i.test(rawAvatar)) {
          return;
        }

        try {
          const { data, error } = await supabase.storage
            .from(PROFILE_MEDIA_BUCKET)
            .createSignedUrl(rawAvatar, PROFILE_MEDIA_SIGNED_SECONDS);

          if (error || !data?.signedUrl) {
            console.warn(
              "Unable to create profile avatar URL:",
              error?.message || rawAvatar,
            );
            return;
          }

          profileCacheRef.current[id] = {
            ...profile,
            profile_photo_url: data.signedUrl,
          };

          void Image.prefetch(data.signedUrl).catch(() => undefined);
        } catch (error) {
          console.warn("Profile avatar hydration failed:", error);
        }
      }),
    );
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Map DB row without waiting for images                                   */
  /* ------------------------------------------------------------------------ */

  const mapRow = useCallback(
    (row: Record<string, any>, currentUserId: string): ChatMessage => {
      const senderId = String(row.sender_id || "");

      const profile = profileCacheRef.current[senderId];
      const decodedBody = decodeMessageBody(
        typeof row.message_body === "string" ? row.message_body : null,
      );

      const mediaPath =
        typeof row.media_url === "string" && row.media_url.trim()
          ? row.media_url.trim()
          : null;

      const directUrl =
        ["image", "video", "audio"].includes(String(row.message_type || "")) &&
        mediaPath &&
        /^https?:\/\//i.test(mediaPath)
          ? mediaPath
          : null;

      return {
        id: String(row.id),

        roomId: String(row.room_id || roomId),

        senderId,

        senderName:
          senderId === currentUserId ? "You" : getProfileName(profile),

        senderUsername:
          senderId === currentUserId ? null : getProfileUsername(profile),

        senderAvatar: getProfileAvatar(profile),

        messageType: String(row.message_type || "text"),

        messageBody: decodedBody.body,

        mediaPath,

        mediaUrl: directUrl,

        createdAt: String(row.created_at || new Date().toISOString()),
        replyToId: decodedBody.replyToId,
        mentions: decodedBody.mentions,
        audioDuration:
          typeof row.audio_duration_ms === "number"
            ? Math.max(0, Math.round(row.audio_duration_ms / 1000))
            : undefined,
      };
    },
    [roomId],
  );

  const resolveReplyReferences = useCallback((list: ChatMessage[]) => {
    const byId = new Map(list.map((message) => [message.id, message]));

    return list.map((message) => {
      if (!message.replyToId) {
        return message;
      }

      const target = byId.get(message.replyToId);

      if (!target) {
        return { ...message, replyTo: message.replyTo || null };
      }

      return {
        ...message,
        replyTo: {
          id: target.id,
          senderName: target.senderName,
          messageBody:
            target.messageBody?.trim() ||
            (target.messageType === "image" ? "Photo" : "Message"),
          messageType: target.messageType,
        },
      };
    });
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Background image hydration                                               */
  /* ------------------------------------------------------------------------ */

  const hydrateImageMessages = useCallback(
    async (messageList: ChatMessage[]) => {
      const mediaMessages = messageList.filter(
        (message) =>
          (message.messageType === "image" ||
            message.messageType === "video" ||
            message.messageType === "audio") &&
          message.mediaPath &&
          !message.mediaUrl,
      );

      if (!mediaMessages.length) {
        return;
      }

      await Promise.all(
        mediaMessages.map(async (message) => {
          try {
            const signedUrl = await createMediaUrl(
              message.mediaPath,
              message.messageType === "image",
            );

            if (!signedUrl || !mountedRef.current) {
              return;
            }

            setMessages((current) =>
              current.map((item) =>
                item.id === message.id
                  ? {
                      ...item,
                      mediaUrl: signedUrl,
                    }
                  : item,
              ),
            );
          } catch (error) {
            console.warn("Image hydration failed:", error);
          }
        }),
      );
    },
    [createMediaUrl],
  );

  /* ------------------------------------------------------------------------ */
  /* Load room                                                                */
  /* ------------------------------------------------------------------------ */

  const loadRoom = useCallback(
    async (currentUserId: string) => {
      const [
        roomResult,
        membershipResult,
        participantResult,
        roomMembersResult,
        messagesResult,
      ] = await Promise.all([
        supabase.from("rooms").select("*").eq("id", roomId).maybeSingle(),

        supabase
          .from("room_members")
          .select("user_id")
          .eq("room_id", roomId)
          .eq("user_id", currentUserId)
          .maybeSingle(),

        supabase
          .from("room_members")
          .select("user_id", {
            count: "exact",
            head: true,
          })
          .eq("room_id", roomId),

        supabase.from("room_members").select("user_id").eq("room_id", roomId),

        supabase
          .from("room_messages")
          .select("*")
          .eq("room_id", roomId)
          .is("deleted_at", null)
          .order("created_at", {
            ascending: true,
          })
          .limit(MAX_MESSAGES),
      ]);

      if (roomResult.error) {
        throw roomResult.error;
      }

      if (!roomResult.data) {
        throw new Error("This room could not be found.");
      }

      if (messagesResult.error) {
        throw messagesResult.error;
      }

      const roomData = roomResult.data as RoomData;

      /*
       * Render room identity and membership
       * immediately after the parallel query.
       */
      setRoom(roomData);

      setRoomName(getRoomName(roomData));

      setRoomDescription(getRoomDescription(roomData));

      setRoomImage(getRoomImage(roomData));

      setIsMember(Boolean(membershipResult.data));

      if (typeof participantResult.count === "number") {
        setParticipantCount(participantResult.count);
      }

      const rows = (messagesResult.data || []) as Record<string, any>[];

      const senderIds = rows
        .map((row) => String(row.sender_id || ""))
        .filter(Boolean);

      const roomMemberIds = (roomMembersResult.data || [])
        .map((row: any) => String(row.user_id || ""))
        .filter(Boolean);

      const allProfileIds = [...new Set([...senderIds, ...roomMemberIds])];

      /*
       * Do not make profile retrieval a
       * blocker for displaying messages.
       */
      const basicMessages = rows
        .map((row) => mapRow(row, currentUserId))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      setMessages(resolveReplyReferences(basicMessages));

      /*
       * Profile names/avatars resolve
       * after the conversation is already
       * on screen.
       */
      void (async () => {
        await loadProfiles(allProfileIds);
        await hydrateProfileAvatars(allProfileIds);

        if (!mountedRef.current) {
          return;
        }

        setMessages((current) =>
          current.map((message) => {
            const profile = profileCacheRef.current[message.senderId];

            if (!profile) {
              return message;
            }

            return {
              ...message,
              senderName:
                message.senderId === currentUserId
                  ? "You"
                  : getProfileName(profile),
              senderUsername:
                message.senderId === currentUserId
                  ? null
                  : getProfileUsername(profile),
              senderAvatar: getProfileAvatar(profile),
            };
          }),
        );

        setMentionMembers(
          roomMemberIds
            .map((memberId) => {
              const profile = profileCacheRef.current[memberId];

              if (!profile) {
                return null;
              }

              const username = getProfileUsername(profile);

              if (!username) {
                return null;
              }

              return {
                userId: memberId,
                name: getProfileName(profile),
                username,
                avatar: getProfileAvatar(profile),
              };
            })
            .filter(Boolean) as MentionMember[],
        );
      })();

      /*
       * Images are also resolved after
       * the conversation is visible.
       */
      void hydrateImageMessages(basicMessages);
    },
    [
      hydrateImageMessages,
      hydrateProfileAvatars,
      loadProfiles,
      mapRow,
      resolveReplyReferences,
      roomId,
    ],
  );

  /* ------------------------------------------------------------------------ */
  /* Realtime                                                                  */
  /* ------------------------------------------------------------------------ */

  const startRealtime = useCallback(() => {
    if (!roomId) {
      return;
    }

    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
    }

    const channel = supabase
      .channel(`room-chat-${roomId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "room_messages",
          filter: `room_id=eq.${roomId}`,
        },
        async (payload) => {
          try {
            const currentUserId = userIdRef.current;

            if (!currentUserId) {
              return;
            }

            const row = payload.new as Record<string, any>;

            const senderId = String(row.sender_id || "");

            await loadProfiles([senderId]);
            await hydrateProfileAvatars([senderId]);

            const incoming = mapRow(row, currentUserId);

            if (!mountedRef.current) {
              return;
            }

            setMessages((current) => {
              const exact = current.some(
                (message) => message.id === incoming.id,
              );

              if (exact) {
                return current;
              }

              const optimisticIndex = current.findIndex(
                (message) =>
                  message.isOptimistic &&
                  message.senderId === incoming.senderId &&
                  message.messageType === incoming.messageType &&
                  message.messageBody === incoming.messageBody &&
                  (!incoming.mediaPath ||
                    !message.mediaPath ||
                    incoming.mediaPath === message.mediaPath),
              );

              if (optimisticIndex >= 0) {
                const updated = [...current];

                const previous = updated[optimisticIndex];

                updated[optimisticIndex] = {
                  ...incoming,
                  mediaUrl: incoming.mediaUrl || previous.mediaUrl,
                  imageWidth: incoming.imageWidth || previous.imageWidth,
                  imageHeight: incoming.imageHeight || previous.imageHeight,
                  isOptimistic: false,
                };

                return updated;
              }

              return [...current, incoming];
            });

            if (
              ["image", "video", "audio"].includes(incoming.messageType) &&
              incoming.mediaPath
            ) {
              void hydrateImageMessages([incoming]);
            }

            setTimeout(() => {
              listRef.current?.scrollToEnd({
                animated: true,
              });
            }, 40);
          } catch (error) {
            console.warn("Realtime message failed:", error);
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "room_messages",
          filter: `room_id=eq.${roomId}`,
        },
        async (payload) => {
          try {
            const currentUserId = userIdRef.current;

            if (!currentUserId) {
              return;
            }

            const row = payload.new as Record<string, any>;

            if (row.deleted_at) {
              const deletedId = String(row.id || "");

              if (deletedId) {
                setMessages((current) =>
                  current.filter((message) => message.id !== deletedId),
                );
              }

              return;
            }

            const senderId = String(row.sender_id || "");

            await loadProfiles([senderId]);
            await hydrateProfileAvatars([senderId]);

            const incoming = mapRow(row, currentUserId);

            if (!mountedRef.current) {
              return;
            }

            setMessages((current) =>
              current.map((message) =>
                message.id === incoming.id
                  ? {
                      ...incoming,
                      mediaUrl: incoming.mediaUrl || message.mediaUrl,
                      imageWidth: incoming.imageWidth || message.imageWidth,
                      imageHeight: incoming.imageHeight || message.imageHeight,
                      replyTo: message.replyTo || null,
                    }
                  : message,
              ),
            );

            if (
              ["image", "video", "audio"].includes(incoming.messageType) &&
              incoming.mediaPath
            ) {
              void hydrateImageMessages([incoming]);
            }
          } catch (error) {
            console.warn("Realtime message update failed:", error);
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "room_messages",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          const deletedId = String((payload.old as any)?.id || "");

          if (!deletedId) {
            return;
          }

          setMessages((current) =>
            current.filter((message) => message.id !== deletedId),
          );
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "room_call_requests",
          filter: `room_id=eq.${roomId}`,
        },
        async (payload) => {
          const row = payload.new as Record<string, any>;
          const requesterId = String(row.requester_id || "");
          const currentUserId = userIdRef.current;

          if (!requesterId || requesterId === currentUserId) {
            return;
          }

          const callType = row.call_type as "voice" | "phone" | "video";
          if (!callType) {
            return;
          }

          await loadProfiles([requesterId]);
          const profile = profileCacheRef.current[requesterId];

          setIncomingCallRequest({
            id: String(row.id),
            requesterId,
            requesterName: getProfileName(profile),
            callType,
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "room_call_requests",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          const row = payload.new as Record<string, any>;
          const currentUserId = userIdRef.current;

          if (String(row.requester_id || "") === currentUserId) {
            const status = String(row.status || "");
            const callType = String(row.call_type || "call");
            if (status === "accepted") {
              Alert.alert(
                "Call request accepted",
                `${callType} call request was accepted.`,
              );
            } else if (status === "declined") {
              Alert.alert(
                "Call request declined",
                `${callType} call request was declined.`,
              );
            }
          }

          if (row.status !== "pending") {
            setIncomingCallRequest((current) =>
              current && current.id === String(row.id) ? null : current,
            );
          }
        },
      )
      .subscribe();

    channelRef.current = channel;
  }, [
    hydrateImageMessages,
    hydrateProfileAvatars,
    loadProfiles,
    mapRow,
    roomId,
  ]);

  /* ------------------------------------------------------------------------ */
  /* Initialize                                                               */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    mountedRef.current = true;

    const initialize = async () => {
      try {
        setLoading(true);

        setErrorMessage("");

        const currentUserId = await getCurrentUser();

        userIdRef.current = currentUserId;

        startRealtime();

        await loadRoom(currentUserId);

        if (!mountedRef.current) {
          return;
        }

        setLoading(false);

        setTimeout(() => {
          listRef.current?.scrollToEnd({
            animated: false,
          });
        }, 80);
      } catch (error: any) {
        console.error("Room initialization failed:", error);

        if (mountedRef.current) {
          setErrorMessage(
            error?.message || "Unable to open this room right now.",
          );

          setLoading(false);
        }
      }
    };

    initialize();

    return () => {
      mountedRef.current = false;

      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);

        channelRef.current = null;
      }
    };
  }, [getCurrentUser, loadRoom, startRealtime]);

  useEffect(() => {
    initialScrollDoneRef.current = false;
    isNearBottomRef.current = true;
    setShowJumpToLatest(false);
  }, [roomId]);

  /* ------------------------------------------------------------------------ */
  /* Android hardware back                                                    */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (showCameraCapture) {
          if (videoRecording) {
            discardVideoRef.current = true;
            cameraRef.current?.stopRecording?.();
            setVideoRecording(false);
          }
          setShowCameraCapture(false);
          setCameraReady(false);
          return true;
        }

        if (showCameraPreview) {
          if (!uploadingImage) {
            setShowCameraPreview(false);

            setCameraPhoto(null);

            setCameraCaption("");
          }

          return true;
        }

        if (showEmojiPicker) {
          setShowEmojiPicker(false);

          return true;
        }

        if (showMenu) {
          setShowMenu(false);

          return true;
        }

        if (showSearch) {
          setShowSearch(false);

          setSearchQuery("");

          setSearchFeedback("");

          return true;
        }

        router.replace("/(app)/(tabs)/messages");

        return true;
      },
    );

    return () => {
      subscription.remove();
    };
  }, [
    router,
    showCameraPreview,
    showCameraCapture,
    videoRecording,
    showEmojiPicker,
    showMenu,
    showSearch,
    uploadingImage,
  ]);

  /* ------------------------------------------------------------------------ */
  /* Back                                                                      */
  /* ------------------------------------------------------------------------ */

  const goBackToMessages = useCallback(() => {
    router.replace("/(app)/(tabs)/messages");
  }, [router]);

  /* ------------------------------------------------------------------------ */
  /* Room navigation                                                          */
  /* ------------------------------------------------------------------------ */

  const openRoomInfo = useCallback(() => {
    router.push({
      pathname: "/(app)/room-info/[id]",
      params: {
        id: roomId,
      },
    } as any);
  }, [roomId, router]);

  const openParticipants = useCallback(() => {
    router.push({
      pathname: "/(app)/room-participants/[id]",
      params: {
        id: roomId,
      },
    } as any);
  }, [roomId, router]);

  /* ------------------------------------------------------------------------ */
  /* Participant profile placeholder                                         */
  /* ------------------------------------------------------------------------ */

  const handleParticipantAvatarPress = useCallback((participantId: string) => {
    /*
     * TODO:
     *
     * Connect to /profile/[id]
     * when the final public profile
     * route is finalized.
     */
    void participantId;
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Search                                                                    */
  /* ------------------------------------------------------------------------ */

  const searchMatches = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    if (!query) {
      return [];
    }

    return messages
      .map((message, index) => {
        const body = message.messageBody || "";

        const sender = message.senderName || "";

        if (
          body.toLowerCase().includes(query) ||
          sender.toLowerCase().includes(query)
        ) {
          return index;
        }

        return -1;
      })
      .filter((index) => index >= 0);
  }, [messages, searchQuery]);

  useEffect(() => {
    setSearchIndex(0);

    setSearchFeedback("");
  }, [searchQuery]);

  const jumpToSearchResult = useCallback(
    (index: number) => {
      if (index < 0 || index >= searchMatches.length) {
        return;
      }

      listRef.current?.scrollToIndex({
        index: searchMatches[index],
        animated: true,
        viewPosition: 0.4,
      });
    },
    [searchMatches],
  );

  const searchPrevious = useCallback(() => {
    if (!searchMatches.length) {
      setSearchFeedback("No results found.");
      return;
    }

    if (searchIndex <= 0) {
      setSearchFeedback("You are at the first result.");
      return;
    }

    const nextIndex = searchIndex - 1;

    setSearchIndex(nextIndex);

    setSearchFeedback("");

    jumpToSearchResult(nextIndex);
  }, [jumpToSearchResult, searchIndex, searchMatches.length]);

  const searchNext = useCallback(() => {
    if (!searchMatches.length) {
      setSearchFeedback("No results found.");
      return;
    }

    if (searchIndex >= searchMatches.length - 1) {
      setSearchFeedback("You are at the last result.");
      return;
    }

    const nextIndex = searchIndex + 1;

    setSearchIndex(nextIndex);

    setSearchFeedback("");

    jumpToSearchResult(nextIndex);
  }, [jumpToSearchResult, searchIndex, searchMatches.length]);

  /* ------------------------------------------------------------------------ */
  /* Message actions                                                          */
  /* ------------------------------------------------------------------------ */

  const handleMessageLongPress = useCallback((message: ChatMessage) => {
    setSelectedMessage(message);
  }, []);

  const closeMessageActions = useCallback(() => {
    setSelectedMessage(null);
  }, []);

  const startMessageEdit = useCallback(() => {
    const message = selectedMessage;
    const currentUserId = userIdRef.current;

    if (
      !message ||
      !currentUserId ||
      message.senderId !== currentUserId ||
      message.isOptimistic ||
      !["text", "image"].includes(message.messageType)
    ) {
      return;
    }

    setSelectedMessage(null);
    setReplyingTo(null);
    setEditingMessageId(message.id);
    setMessageText(message.messageBody ?? "");
  }, [selectedMessage]);

  const startMessageReply = useCallback(() => {
    const message = selectedMessage;

    if (!message) {
      return;
    }

    setSelectedMessage(null);
    setEditingMessageId(null);
    setReplyingTo({
      id: message.id,
      senderName: message.senderName || "You",
      messageBody:
        message.messageBody?.trim() ||
        (message.messageType === "image" ? "Photo" : "Message"),
      messageType: message.messageType,
    });
  }, [selectedMessage]);

  const reactToSelectedMessage = useCallback(
    (reaction: string) => {
      const message = selectedMessage;
      const currentUserId = userIdRef.current;

      if (!message || !currentUserId) {
        return;
      }

      setMessageReactions((current) => {
        const existing = current[message.id] || [];
        const next = existing.includes(reaction)
          ? existing.filter((item) => item !== reaction)
          : [...existing, reaction];

        return {
          ...current,
          [message.id]: next,
        };
      });

      setSelectedMessage(null);
    },
    [selectedMessage],
  );

  const copyMessage = useCallback(async () => {
    const message = selectedMessage;

    if (!message) {
      return;
    }

    setSelectedMessage(null);

    const textToCopy = message.messageBody?.trim();

    if (!textToCopy) {
      Alert.alert(
        "Nothing to copy",
        message.messageType === "image"
          ? "This photo has no caption to copy."
          : "This message has no text to copy.",
      );
      return;
    }

    try {
      await Clipboard.setStringAsync(textToCopy);
      Alert.alert("Copied", "Message copied to clipboard.");
    } catch (error: any) {
      Alert.alert(
        "Unable to copy",
        error?.message || "The message could not be copied.",
      );
    }
  }, [selectedMessage]);

  const deleteMessage = useCallback(() => {
    const message = selectedMessage;
    const currentUserId = userIdRef.current;

    if (
      !message ||
      !currentUserId ||
      message.senderId !== currentUserId ||
      message.isOptimistic
    ) {
      return;
    }

    setSelectedMessage(null);

    Alert.alert(
      "Delete message?",
      "This message will be removed from the room.",
      [
        {
          text: "Cancel",
          style: "cancel",
        },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            const previousMessage = message;

            setMessages((current) =>
              current.filter((item) => item.id !== previousMessage.id),
            );

            const { error } = await supabase
              .from("room_messages")
              .update({
                deleted_at: new Date().toISOString(),
              })
              .eq("id", previousMessage.id)
              .eq("room_id", roomId)
              .eq("sender_id", currentUserId);

            if (error) {
              setMessages((current) =>
                [...current, previousMessage].sort((a, b) =>
                  a.createdAt.localeCompare(b.createdAt),
                ),
              );

              Alert.alert(
                "Unable to delete",
                error.message || "The message could not be deleted.",
              );
            }
          },
        },
      ],
    );
  }, [roomId, selectedMessage]);

  const forwardMessage = useCallback(() => {
    const message = selectedMessage;

    if (!message) {
      return;
    }

    setSelectedMessage(null);

    const payload = encodeURIComponent(
      JSON.stringify({
        id: message.id,
        roomId: message.roomId,
        messageType: message.messageType,
        messageBody: message.messageBody,
        mediaPath: message.mediaPath,
      }),
    );

    router.push({
      pathname: "/(app)/(tabs)/messages",
      params: {
        tab: "all",
        forward: payload,
      },
    });
  }, [router, selectedMessage]);

  const startAudioRecording = useCallback(async () => {
    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          "Microphone permission",
          "Microphone access is required to record a voice message.",
        );
        return;
      }

      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: true,
      });

      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();

      recordingStartedAtRef.current = Date.now();
      setRecordingSeconds(0);
      setRecording(true);
    } catch (error: any) {
      Alert.alert(
        "Unable to record",
        error?.message || "Audio recording could not be started.",
      );
    }
  }, [audioRecorder]);

  const stopAudioRecording = useCallback(async () => {
    const optimisticId = `local-audio-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;

    try {
      await audioRecorder.stop();

      const uri = audioRecorder.uri;
      const duration = Math.max(
        1,
        recordingStartedAtRef.current
          ? Math.floor((Date.now() - recordingStartedAtRef.current) / 1000)
          : recordingSeconds,
      );

      setRecording(false);
      recordingStartedAtRef.current = null;
      setRecordingSeconds(0);

      if (!uri) {
        throw new Error("The recording file could not be found.");
      }

      const currentUserId = userIdRef.current;

      if (!currentUserId || !roomId || !isMember) {
        return;
      }

      const replyContext = replyingTo;

      const localAudio: ChatMessage = {
        id: optimisticId,
        roomId,
        senderId: currentUserId,
        senderName: "You",
        senderUsername: null,
        senderAvatar: null,
        messageType: "audio",
        messageBody: null,
        mediaPath: uri,
        mediaUrl: uri,
        createdAt: new Date().toISOString(),
        isOptimistic: true,
        audioDuration: duration,
        mentions: [],
        replyToId: replyContext?.id || null,
        replyTo: replyContext || null,
      };

      setMessages((current) => [...current, localAudio]);

      setTimeout(() => {
        listRef.current?.scrollToEnd({ animated: true });
      }, 30);

      /*
       * Read the real native recording file before uploading it.
       */
      const localFile = new File(uri);
      const fileSize = localFile.size;

      if (!fileSize || fileSize < 1000) {
        throw new Error(
          `The recorded audio file could not be read correctly. File size: ${
            fileSize || 0
          } bytes.`,
        );
      }

      const arrayBuffer = await localFile.arrayBuffer();

      if (arrayBuffer.byteLength < 1000) {
        throw new Error(
          `The recorded audio data is invalid. ArrayBuffer size: ${arrayBuffer.byteLength} bytes.`,
        );
      }

      /*
       * Store audio under the same room-media bucket used by images.
       */
      const fileName = `${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 9)}.m4a`;
      const storagePath = `${roomId}/${currentUserId}/${fileName}`;

      setMessages((current) =>
        current.map((message) =>
          message.id === optimisticId
            ? {
                ...message,
                mediaPath: storagePath,
              }
            : message,
        ),
      );

      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, arrayBuffer, {
          contentType: "audio/mp4",
          cacheControl: "3600",
          upsert: false,
        });

      if (uploadError) {
        throw uploadError;
      }

      /*
       * Persist the audio message in room_messages.
       * The reply reference is kept inside the existing message_body
       * metadata so no extra reply column is required at this stage.
       */
      const messageBody = replyContext?.id
        ? encodeMessageBody("", {
            replyToId: replyContext.id,
            mentions: [],
          })
        : null;

      const { data, error } = await supabase
        .from("room_messages")
        .insert({
          room_id: roomId,
          sender_id: currentUserId,
          message_type: "audio",
          message_body: messageBody,
          media_url: storagePath,
          audio_duration_ms: duration * 1000,
          audio_mime_type: "audio/mp4",
        })
        .select("*")
        .single();

      if (error) {
        await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);
        throw error;
      }

      if (!data) {
        throw new Error("The audio message was not saved.");
      }

      const authoritative = mapRow(data as Record<string, any>, currentUserId);

      setMessages((current) =>
        current.map((message) =>
          message.id === optimisticId
            ? {
                ...authoritative,
                mediaPath: storagePath,
                mediaUrl: uri,
                audioDuration: duration,
                replyTo: replyContext || null,
                isOptimistic: false,
              }
            : message,
        ),
      );

      setReplyingTo(null);

      /*
       * Get a signed URL for the persisted audio in the background.
       */
      const { data: signedData, error: signedError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .createSignedUrl(storagePath, SIGNED_URL_SECONDS);

      if (!signedError && signedData?.signedUrl && mountedRef.current) {
        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId || message.mediaPath === storagePath
              ? {
                  ...message,
                  mediaUrl: signedData.signedUrl,
                }
              : message,
          ),
        );
      }
    } catch (error: any) {
      setMessages((current) =>
        current.filter((message) => message.id !== optimisticId),
      );

      setRecording(false);
      recordingStartedAtRef.current = null;
      setRecordingSeconds(0);

      Alert.alert(
        "Audio not sent",
        error?.message ||
          "Something went wrong while sending the audio message.",
      );
    }
  }, [audioRecorder, isMember, mapRow, recordingSeconds, replyingTo, roomId]);

  const selectMention = useCallback(
    (member: MentionMember) => {
      const atIndex = messageText.lastIndexOf("@");

      if (atIndex < 0) {
        return;
      }

      const nextText = `${messageText.slice(0, atIndex)}@${member.username} `;
      setMessageText(nextText);
    },
    [messageText],
  );

  const requestCall = useCallback(
    async (type: "voice" | "phone" | "video") => {
      const currentUserId = userIdRef.current;

      if (!currentUserId || !roomId || !isMember) {
        return;
      }

      const { error } = await supabase.from("room_call_requests").insert({
        room_id: roomId,
        requester_id: currentUserId,
        call_type: type,
        status: "pending",
      });

      if (error) {
        Alert.alert(
          "Call request failed",
          error.message || "The call request could not be sent.",
        );
        return;
      }

      setCallRequestVisible(false);
      const label =
        type === "voice" ? "Voice" : type === "video" ? "Video" : "Phone";
      Alert.alert("Call requested", `${label} call request sent to the room.`);
    },
    [isMember, roomId],
  );

  const respondToCallRequest = useCallback(
    async (status: "accepted" | "declined") => {
      if (!incomingCallRequest || !roomId) {
        return;
      }

      const currentUserId = userIdRef.current;

      if (!currentUserId) {
        return;
      }

      const { error } = await supabase
        .from("room_call_requests")
        .update({
          status,
          responder_id: currentUserId,
          responded_at: new Date().toISOString(),
        })
        .eq("id", incomingCallRequest.id)
        .eq("room_id", roomId);

      if (error) {
        Alert.alert(
          "Call request",
          error.message || "Unable to respond to this call request.",
        );
        return;
      }

      setIncomingCallRequest(null);

      if (status === "accepted") {
        Alert.alert(
          "Call accepted",
          "The room call request was accepted. The live voice/video connection still needs the calling transport to be connected.",
        );
      }
    },
    [incomingCallRequest, roomId],
  );

  const exportChat = useCallback(async () => {
    const content = messages
      .map((message) => {
        const body =
          message.messageBody ||
          (message.messageType === "image"
            ? "[Photo]"
            : message.messageType === "audio"
              ? `[Voice message ${message.audioDuration || 0}s]`
              : "[Message]");
        return `[${getDateSeparatorLabel(message.createdAt)} ${formatTime(message.createdAt)}] ${message.senderName}${message.senderUsername ? ` (@${message.senderUsername})` : ""}: ${body}`;
      })
      .join("\n");

    try {
      await Share.share({
        title: `${roomName} chat`,
        message: `${roomName}\n\n${content}`.trim(),
      });
    } catch (error: any) {
      Alert.alert(
        "Unable to export chat",
        error?.message || "The chat could not be exported.",
      );
    }
  }, [messages, roomName]);

  const playChat = useCallback(() => {
    if (!messages.length) {
      return;
    }

    setShowMenu(false);
    setPlayIndex(0);
    setShowPlayChat(true);

    if (playTimerRef.current) {
      clearInterval(playTimerRef.current);
    }

    playTimerRef.current = setInterval(() => {
      setPlayIndex((current) => {
        if (current >= messages.length - 1) {
          if (playTimerRef.current) {
            clearInterval(playTimerRef.current);
            playTimerRef.current = null;
          }
          return current;
        }
        return current + 1;
      });
    }, 1800);
  }, [messages.length]);

  /* ------------------------------------------------------------------------ */
  /* Text messages                                                            */
  /* ------------------------------------------------------------------------ */

  const sendText = useCallback(
    async (explicitText?: string) => {
      const text = (explicitText ?? messageText).trim();

      const currentUserId = userIdRef.current;

      if (!text || !currentUserId || !roomId || !isMember) {
        return;
      }

      if (editingMessageId) {
        const targetId = editingMessageId;
        const targetMessage = messages.find(
          (message) => message.id === targetId,
        );
        const mentions = getMentionsForText(text, mentionMembers);

        setMessageText("");
        setEditingMessageId(null);

        try {
          const { data, error } = await supabase
            .from("room_messages")
            .update({
              message_body: encodeMessageBody(text, {
                replyToId: targetMessage?.replyToId || null,
                mentions,
              }),
            })
            .eq("id", targetId)
            .eq("room_id", roomId)
            .eq("sender_id", currentUserId)
            .select("*")
            .single();

          if (error) {
            throw error;
          }

          if (!data) {
            return;
          }

          const authoritative = mapRow(
            data as Record<string, any>,
            currentUserId,
          );

          setMessages((current) =>
            current.map((message) =>
              message.id === targetId
                ? {
                    ...authoritative,
                    replyTo: message.replyTo || authoritative.replyTo || null,
                    replyToId:
                      message.replyToId || authoritative.replyToId || null,
                    mentions,
                  }
                : message,
            ),
          );
        } catch (error: any) {
          setEditingMessageId(targetId);
          setMessageText(text);

          Alert.alert(
            "Message not updated",
            error?.message || "Something went wrong while editing the message.",
          );
        }

        return;
      }

      const replyContext = replyingTo;
      const mentions = getMentionsForText(text, mentionMembers);

      setMessageText("");

      setReplyingTo(null);

      setShowEmojiPicker(false);

      const optimisticId = `local-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;

      const optimistic: ChatMessage = {
        id: optimisticId,

        roomId,

        senderId: currentUserId,

        senderName: "You",

        senderUsername: null,

        senderAvatar: null,

        messageType: "text",

        messageBody: text,

        mediaPath: null,

        mentions,

        replyToId: replyContext?.id || null,

        mediaUrl: null,

        createdAt: new Date().toISOString(),

        isOptimistic: true,

        replyTo: replyContext,
      };

      setMessages((current) => [...current, optimistic]);

      setTimeout(() => {
        listRef.current?.scrollToEnd({
          animated: true,
        });
      }, 30);

      try {
        const { data, error } = await supabase
          .from("room_messages")
          .insert({
            room_id: roomId,
            sender_id: currentUserId,
            message_type: "text",
            message_body: encodeMessageBody(text, {
              replyToId: replyContext?.id || null,
              mentions,
            }),
          })
          .select("*")
          .single();

        if (error) {
          throw error;
        }

        if (!data) {
          return;
        }

        const authoritative = mapRow(
          data as Record<string, any>,
          currentUserId,
        );

        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId
              ? {
                  ...authoritative,
                  replyTo: message.replyTo || null,
                }
              : message,
          ),
        );
      } catch (error: any) {
        setMessages((current) =>
          current.filter((message) => message.id !== optimisticId),
        );

        Alert.alert(
          "Message not sent",
          error?.message || "Something went wrong while sending the message.",
        );
      }
    },
    [
      editingMessageId,
      isMember,
      mapRow,
      messageText,
      mentionMembers,
      messages,
      replyingTo,
      roomId,
    ],
  );

  /* ------------------------------------------------------------------------ */
  /* Camera                                                                    */
  /* ------------------------------------------------------------------------ */

  const openCamera = useCallback(async () => {
    try {
      const permission = await requestCameraPermission();

      if (!permission.granted) {
        Alert.alert(
          "Camera permission required",
          "1Go needs camera permission to take a photo.",
        );
        return;
      }

      setCameraCaptureMode("picture");
      setCameraFacing("back");
      setCameraReady(false);
      setShowCameraCapture(true);
    } catch (error: any) {
      Alert.alert(
        "Camera error",
        error?.message || "Unable to open the camera.",
      );
    }
  }, [requestCameraPermission]);

  const openVideoCamera = useCallback(async () => {
    try {
      const cameraPermission = await requestCameraPermission();
      const microphonePermission = await requestMicrophonePermission();

      if (!cameraPermission.granted) {
        Alert.alert(
          "Camera permission required",
          "1Go needs camera permission to record video.",
        );
        return;
      }

      if (!microphonePermission.granted) {
        Alert.alert(
          "Microphone permission required",
          "1Go needs microphone access to record video with sound.",
        );
        return;
      }

      setCameraCaptureMode("video");
      setCameraFacing("back");
      setCameraReady(false);
      setShowCameraCapture(true);
    } catch (error: any) {
      Alert.alert(
        "Camera error",
        error?.message || "Unable to open the video camera.",
      );
    }
  }, [requestCameraPermission, requestMicrophonePermission]);

  const closeCameraCapture = useCallback(() => {
    if (videoRecording) {
      discardVideoRef.current = true;
      cameraRef.current?.stopRecording?.();
      setVideoRecording(false);
    }
    setShowCameraCapture(false);
    setCameraReady(false);
  }, [videoRecording]);

  const capturePhotoFromCamera = useCallback(async () => {
    try {
      if (!cameraRef.current || !cameraReady) {
        return;
      }

      const result = await cameraRef.current.takePictureAsync({ quality: 1 });

      if (!result?.uri) {
        return;
      }

      setCameraPhoto({
        uri: result.uri,
        width: result.width || 1080,
        height: result.height || 1440,
        mimeType: "image/jpeg",
      });
      setCameraCaption("");
      setShowCameraCapture(false);
      setShowCameraPreview(true);
      setCameraReady(false);
    } catch (error: any) {
      Alert.alert(
        "Camera error",
        error?.message || "Unable to capture the photo.",
      );
    }
  }, [cameraReady]);

  const sendVideo = useCallback(
    async (uri: string, durationSeconds: number) => {
      const currentUserId = userIdRef.current;

      if (!currentUserId || !roomId || !isMember) {
        return;
      }

      const optimisticId = `local-video-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const optimistic: ChatMessage = {
        id: optimisticId,
        roomId,
        senderId: currentUserId,
        senderName: "You",
        senderUsername: null,
        senderAvatar: null,
        messageType: "video",
        messageBody: null,
        mediaPath: uri,
        mediaUrl: uri,
        createdAt: new Date().toISOString(),
        isOptimistic: true,
        mentions: [],
        videoDuration: durationSeconds,
      };

      setMessages((current) => [...current, optimistic]);

      setTimeout(() => {
        listRef.current?.scrollToEnd({ animated: true });
      }, 30);

      try {
        setVideoSending(true);
        const localFile = new File(uri);
        const fileSize = localFile.size;

        if (!fileSize || fileSize < 1000) {
          throw new Error("The recorded video could not be read correctly.");
        }

        const arrayBuffer = await localFile.arrayBuffer();

        if (arrayBuffer.byteLength < 1000) {
          throw new Error("The recorded video data is invalid.");
        }

        const isQuickTime = /\.mov$/i.test(uri);
        const extension = isQuickTime ? "mov" : "mp4";
        const contentType = isQuickTime ? "video/quicktime" : "video/mp4";
        const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${extension}`;
        const storagePath = `${roomId}/${currentUserId}/${fileName}`;

        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId
              ? { ...message, mediaPath: storagePath }
              : message,
          ),
        );

        const { error: uploadError } = await supabase.storage
          .from(STORAGE_BUCKET)
          .upload(storagePath, arrayBuffer, {
            contentType,
            cacheControl: "3600",
            upsert: false,
          });

        if (uploadError) {
          throw uploadError;
        }

        const { data, error } = await supabase
          .from("room_messages")
          .insert({
            room_id: roomId,
            sender_id: currentUserId,
            message_type: "video",
            message_body: null,
            media_url: storagePath,
          })
          .select("*")
          .single();

        if (error) {
          await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);
          throw error;
        }

        if (!data) {
          return;
        }

        const authoritative = mapRow(
          data as Record<string, any>,
          currentUserId,
        );

        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId
              ? {
                  ...authoritative,
                  mediaPath: storagePath,
                  mediaUrl: uri,
                  isOptimistic: false,
                }
              : message,
          ),
        );

        const signedUrl = await createMediaUrl(storagePath, false);

        if (signedUrl && mountedRef.current) {
          setMessages((current) =>
            current.map((message) =>
              message.id === optimisticId
                ? { ...message, mediaUrl: signedUrl }
                : message,
            ),
          );
        }
      } catch (error: any) {
        setMessages((current) =>
          current.filter((message) => message.id !== optimisticId),
        );
        Alert.alert(
          "Video not sent",
          error?.message || "Something went wrong while sending the video.",
        );
      } finally {
        setVideoSending(false);
      }
    },
    [createMediaUrl, isMember, mapRow, roomId],
  );

  const toggleVideoRecording = useCallback(async () => {
    if (!cameraRef.current || !cameraReady || videoSending) {
      return;
    }

    if (videoRecording) {
      cameraRef.current.stopRecording();
      return;
    }

    try {
      discardVideoRef.current = false;
      videoStartedAtRef.current = Date.now();
      setVideoRecording(true);

      const result = await cameraRef.current.recordAsync({ maxDuration: 60 });
      const duration = Math.max(
        1,
        videoStartedAtRef.current
          ? Math.floor((Date.now() - videoStartedAtRef.current) / 1000)
          : 1,
      );

      setVideoRecording(false);
      videoStartedAtRef.current = null;

      if (!result?.uri || discardVideoRef.current) {
        discardVideoRef.current = false;
        return;
      }

      setShowCameraCapture(false);
      setCameraReady(false);
      await sendVideo(result.uri, duration);
    } catch (error: any) {
      setVideoRecording(false);
      videoStartedAtRef.current = null;
      Alert.alert(
        "Video recording",
        error?.message || "Unable to record video.",
      );
    }
  }, [cameraReady, sendVideo, videoRecording, videoSending]);

  /* ------------------------------------------------------------------------ */
  /* Send photo                                                                */
  /* ------------------------------------------------------------------------ */

  const sendPhoto = useCallback(async () => {
    const currentUserId = userIdRef.current;

    if (!cameraPhoto || !currentUserId || !roomId || !isMember) {
      return;
    }

    const photo = cameraPhoto;

    const caption = cameraCaption.trim() || null;

    const optimisticId = `local-image-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 7)}`;

    /*
     * Show the local camera image immediately.
     * We do not wait for Supabase.
     */
    const optimistic: ChatMessage = {
      id: optimisticId,

      roomId,

      senderId: currentUserId,

      senderName: "You",

      senderUsername: null,

      senderAvatar: null,

      messageType: "image",

      messageBody: caption,

      mediaPath: null,

      mediaUrl: photo.uri,

      createdAt: new Date().toISOString(),

      isOptimistic: true,

      imageWidth: photo.width,

      imageHeight: photo.height,
    };

    setMessages((current) => [...current, optimistic]);

    setShowCameraPreview(false);

    setCameraPhoto(null);

    setCameraCaption("");

    setTimeout(() => {
      listRef.current?.scrollToEnd({
        animated: true,
      });
    }, 40);

    try {
      setUploadingImage(true);

      /*
       * ----------------------------------------------------------
       * Read actual camera file.
       * ----------------------------------------------------------
       */
      const localFile = new File(photo.uri);

      const fileSize = localFile.size;

      if (!fileSize || fileSize < 1000) {
        throw new Error(
          `The captured image could not be read correctly. File size: ${
            fileSize || 0
          } bytes.`,
        );
      }

      const arrayBuffer = await localFile.arrayBuffer();

      if (arrayBuffer.byteLength < 1000) {
        throw new Error(
          `The captured image data is invalid. ArrayBuffer size: ${arrayBuffer.byteLength} bytes.`,
        );
      }

      /*
       * ----------------------------------------------------------
       * Create Storage path.
       * ----------------------------------------------------------
       */
      const extension = imageExtension(photo.mimeType);

      const fileName = `${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 9)}.${extension}`;

      const storagePath = `${roomId}/${currentUserId}/${fileName}`;

      /*
       * Keep local image visible while upload happens,
       * but now attach the Storage path to the optimistic
       * message so Realtime can deduplicate it later.
       */
      setMessages((current) =>
        current.map((message) =>
          message.id === optimisticId
            ? {
                ...message,
                mediaPath: storagePath,
              }
            : message,
        ),
      );

      /*
       * ----------------------------------------------------------
       * Upload actual binary.
       * ----------------------------------------------------------
       */
      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, arrayBuffer, {
          contentType: photo.mimeType || "image/jpeg",

          cacheControl: "3600",

          upsert: false,
        });

      if (uploadError) {
        throw uploadError;
      }

      /*
       * ----------------------------------------------------------
       * Save room_messages.
       * ----------------------------------------------------------
       */
      const { data, error } = await supabase
        .from("room_messages")
        .insert({
          room_id: roomId,

          sender_id: currentUserId,

          message_type: "image",

          message_body: caption,

          media_url: storagePath,
        })
        .select("*")
        .single();

      if (error) {
        await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);

        throw error;
      }

      if (!data) {
        return;
      }

      const authoritative = mapRow(data as Record<string, any>, currentUserId);

      /*
       * Keep the local camera URI.
       *
       * A signed URL is obtained below
       * without blocking the visible image.
       */
      setMessages((current) =>
        current.map((message) =>
          message.id === optimisticId
            ? {
                ...authoritative,

                mediaPath: storagePath,

                mediaUrl: photo.uri,

                imageWidth: photo.width,

                imageHeight: photo.height,

                isOptimistic: false,
              }
            : message,
        ),
      );

      /*
       * Signed URL happens in the background.
       */
      const signedUrl = await createMediaUrl(storagePath);

      if (signedUrl && mountedRef.current) {
        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId
              ? {
                  ...message,
                  mediaUrl: signedUrl,
                }
              : message,
          ),
        );
      }
    } catch (error: any) {
      setMessages((current) =>
        current.filter((message) => message.id !== optimisticId),
      );

      console.error("PHOTO SEND ERROR:", error);

      Alert.alert(
        "Photo not sent",
        error?.message || "Something went wrong while sending the photo.",
      );
    } finally {
      setUploadingImage(false);
    }
  }, [cameraCaption, cameraPhoto, createMediaUrl, isMember, mapRow, roomId]);

  /* ------------------------------------------------------------------------ */
  /* Image dimensions                                                         */
  /* ------------------------------------------------------------------------ */

  const handleImageSize = useCallback(
    (messageId: string, width: number, height: number) => {
      if (!width || !height) {
        return;
      }

      setMessages((current) =>
        current.map((message) =>
          message.id === messageId
            ? {
                ...message,
                imageWidth: width,
                imageHeight: height,
              }
            : message,
        ),
      );
    },
    [],
  );

  /* ------------------------------------------------------------------------ */
  /* Full image viewer                                                        */
  /* ------------------------------------------------------------------------ */

  const openImage = useCallback((message: ChatMessage) => {
    if (!message.mediaUrl) {
      return;
    }

    setViewerUrl(message.mediaUrl);
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Join room                                                                */
  /* ------------------------------------------------------------------------ */

  const joinRoom = useCallback(async () => {
    const currentUserId = userIdRef.current;

    if (!currentUserId || !roomId) {
      return;
    }

    try {
      setSending(true);

      const { error } = await supabase.from("room_members").insert({
        room_id: roomId,
        user_id: currentUserId,
      });

      if (error) {
        throw error;
      }

      setIsMember(true);

      setParticipantCount((value) => value + 1);

      await loadRoom(currentUserId);

      setTimeout(() => {
        listRef.current?.scrollToEnd({
          animated: false,
        });
      }, 100);
    } catch (error: any) {
      Alert.alert(
        "Unable to join room",
        error?.message || "Something went wrong while joining this room.",
      );
    } finally {
      setSending(false);
    }
  }, [loadRoom, roomId]);

  /* ------------------------------------------------------------------------ */
  /* Leave room                                                               */
  /* ------------------------------------------------------------------------ */

  const leaveRoom = useCallback(() => {
    setShowMenu(false);

    Alert.alert("Leave room?", `You will leave ${roomName}.`, [
      {
        text: "Cancel",
        style: "cancel",
      },
      {
        text: "Leave",
        style: "destructive",
        onPress: async () => {
          const currentUserId = userIdRef.current;

          if (!currentUserId) {
            return;
          }

          try {
            const { error } = await supabase
              .from("room_members")
              .delete()
              .eq("room_id", roomId)
              .eq("user_id", currentUserId);

            if (error) {
              throw error;
            }

            if (channelRef.current) {
              supabase.removeChannel(channelRef.current);

              channelRef.current = null;
            }

            router.replace("/(app)/(tabs)/messages");
          } catch (error: any) {
            Alert.alert(
              "Unable to leave room",
              error?.message || "Something went wrong.",
            );
          }
        },
      },
    ]);
  }, [roomId, roomName, router]);

  const startMessageReplyFromGesture = useCallback((message: ChatMessage) => {
    setEditingMessageId(null);
    setReplyingTo({
      id: message.id,
      senderName: message.senderName || "You",
      messageBody:
        message.messageBody?.trim() ||
        (message.messageType === "image"
          ? "Photo"
          : message.messageType === "audio"
            ? "Voice message"
            : "Message"),
      messageType: message.messageType,
    });
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Render message                                                           */
  /* ------------------------------------------------------------------------ */

  const renderMessage = useCallback(
    ({ item, index }: { item: ChatMessage; index: number }) => {
      const own = item.senderId === userIdRef.current;

      return (
        <MessageBubble
          item={item}
          isOwn={own}
          colors={colors}
          screenWidth={screenWidth}
          onAvatarPress={handleParticipantAvatarPress}
          onImagePress={openImage}
          onImageSize={handleImageSize}
          onLongPress={handleMessageLongPress}
          onSwipeReply={startMessageReplyFromGesture}
          reactions={messageReactions[item.id] || []}
          dateLabel={
            index === 0 ||
            getDateSeparatorLabel(messages[index - 1]?.createdAt || "") !==
              getDateSeparatorLabel(item.createdAt)
              ? getDateSeparatorLabel(item.createdAt)
              : undefined
          }
        />
      );
    },
    [
      colors,
      handleImageSize,
      handleParticipantAvatarPress,
      handleMessageLongPress,
      messageReactions,
      messages,
      openImage,
      screenWidth,
      startMessageReplyFromGesture,
    ],
  );

  const messageViewabilityConfig = useRef({
    itemVisiblePercentThreshold: 35,
  }).current;

  const handleViewableMessagesChanged = useRef(
    ({ viewableItems }: { viewableItems: any[] }) => {
      const first = viewableItems.find((entry) => entry?.item)?.item as
        ChatMessage | undefined;

      if (!first) {
        return;
      }

      setFloatingDateLabel(getDateSeparatorLabel(first.createdAt));
    },
  ).current;

  const handleMessagesScroll = useCallback(
    (event: any) => {
      const { contentOffset, contentSize, layoutMeasurement } =
        event.nativeEvent;
      const distanceFromBottom =
        contentSize.height - (contentOffset.y + layoutMeasurement.height);
      const nearBottom = distanceFromBottom <= 90;

      isNearBottomRef.current = nearBottom;
      setShowJumpToLatest(!nearBottom && messages.length > 0);
      setShowFloatingDate(true);

      if (floatingDateTimeoutRef.current) {
        clearTimeout(floatingDateTimeoutRef.current);
      }

      floatingDateTimeoutRef.current = setTimeout(() => {
        setShowFloatingDate(false);
      }, 1000);
    },
    [messages.length],
  );

  const jumpToLatest = useCallback(() => {
    isNearBottomRef.current = true;
    setShowJumpToLatest(false);
    listRef.current?.scrollToEnd({ animated: true });
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Header                                                                    */
  /* ------------------------------------------------------------------------ */

  const header = (
    <View
      style={[
        styles.header,
        {
          backgroundColor: colors.background,
          borderBottomColor: colors.border,
        },
      ]}
    >
      <TouchableOpacity
        activeOpacity={0.75}
        onPress={goBackToMessages}
        style={styles.headerButton}
      >
        <Ionicons name="chevron-back" size={24} color={colors.textPrimary} />
      </TouchableOpacity>

      <TouchableOpacity
        activeOpacity={0.8}
        onPress={openRoomInfo}
        style={styles.roomIdentity}
      >
        {roomImage ? (
          <Image
            source={{
              uri: roomImage,
              cache: "force-cache",
            }}
            style={styles.roomHeaderImage}
          />
        ) : (
          <View
            style={[
              styles.roomHeaderIcon,
              {
                backgroundColor: colors.primary,
              },
            ]}
          >
            <Ionicons name="chatbubbles" size={20} color="#FFFFFF" />
          </View>
        )}

        <View style={styles.roomHeaderText}>
          <View style={styles.roomTitleRow}>
            <Text
              numberOfLines={1}
              style={[
                styles.roomTitle,
                {
                  color: colors.textPrimary,
                },
              ]}
            >
              {roomName}
            </Text>

            <View style={styles.livePill}>
              <View style={styles.liveDot} />

              <Text style={styles.liveText}>LIVE</Text>
            </View>
          </View>

          <Text
            numberOfLines={1}
            style={[
              styles.participantText,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            {participantCount} {participantCount === 1 ? "person" : "people"}
          </Text>
        </View>
      </TouchableOpacity>

      <TouchableOpacity
        activeOpacity={0.75}
        onPress={openParticipants}
        style={styles.headerButton}
      >
        <Ionicons name="people-outline" size={22} color={colors.textPrimary} />
      </TouchableOpacity>

      <TouchableOpacity
        activeOpacity={0.75}
        onPress={() => setShowMenu(true)}
        style={styles.headerButton}
      >
        <Ionicons
          name="ellipsis-horizontal"
          size={22}
          color={colors.textPrimary}
        />
      </TouchableOpacity>
    </View>
  );

  /* ------------------------------------------------------------------------ */
  /* Inline search bar                                                        */
  /* ------------------------------------------------------------------------ */

  const searchBar = showSearch ? (
    <View
      style={[
        styles.inlineSearchBar,
        {
          backgroundColor: colors.surface,
          borderBottomColor: colors.border,
        },
      ]}
    >
      <TouchableOpacity
        activeOpacity={0.75}
        onPress={() => {
          setShowSearch(false);

          setSearchQuery("");

          setSearchFeedback("");
        }}
        style={styles.searchBackButton}
      >
        <Ionicons name="chevron-back" size={22} color={colors.textPrimary} />
      </TouchableOpacity>

      <View
        style={[
          styles.inlineSearchInputWrap,
          {
            backgroundColor: colors.background,
            borderColor: colors.inputBorder,
          },
        ]}
      >
        <Ionicons
          name="search-outline"
          size={18}
          color={colors.textSecondary}
        />

        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          autoFocus
          placeholder="Search messages"
          placeholderTextColor={colors.textSecondary}
          style={[
            styles.inlineSearchInput,
            {
              color: colors.textPrimary,
            },
          ]}
        />

        {searchQuery.length > 0 ? (
          <Text
            style={[
              styles.searchPosition,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            {searchMatches.length
              ? `${searchIndex + 1}/${searchMatches.length}`
              : "0/0"}
          </Text>
        ) : null}
      </View>

      <TouchableOpacity
        activeOpacity={0.75}
        onPress={searchPrevious}
        style={[
          styles.searchArrowButton,
          {
            backgroundColor: colors.disabledBackground,
          },
        ]}
      >
        <Ionicons name="chevron-up" size={19} color={colors.textPrimary} />
      </TouchableOpacity>

      <TouchableOpacity
        activeOpacity={0.75}
        onPress={searchNext}
        style={[
          styles.searchArrowButton,
          {
            backgroundColor: colors.disabledBackground,
          },
        ]}
      >
        <Ionicons name="chevron-down" size={19} color={colors.textPrimary} />
      </TouchableOpacity>
    </View>
  ) : null;

  /* ------------------------------------------------------------------------ */
  /* Composer                                                                  */
  /* ------------------------------------------------------------------------ */

  const activeMention = findActiveMention(messageText);
  const mentionSuggestions =
    activeMention !== null
      ? mentionMembers
          .filter((member) => member.userId !== userIdRef.current)
          .filter(
            (member) =>
              member.username
                .toLowerCase()
                .startsWith(activeMention.toLowerCase()) ||
              member.name.toLowerCase().includes(activeMention.toLowerCase()),
          )
          .slice(0, 5)
      : [];

  const composer = (
    <View
      style={{
        backgroundColor: colors.background,
        position: "relative",
      }}
    >
      {editingMessageId || replyingTo ? (
        <View
          style={[
            styles.messageContextBar,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.border,
              borderBottomColor: colors.border,
            },
          ]}
        >
          <Ionicons
            name={editingMessageId ? "create-outline" : "return-down-forward"}
            size={18}
            color={colors.primary}
          />

          <View style={styles.messageContextText}>
            <Text
              numberOfLines={1}
              style={[
                styles.messageContextTitle,
                {
                  color: colors.primary,
                },
              ]}
            >
              {editingMessageId
                ? "Editing message"
                : `Replying to ${replyingTo?.senderName || "message"}`}
            </Text>

            <Text
              numberOfLines={1}
              style={[
                styles.messageContextBody,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              {editingMessageId
                ? messageText || "Message"
                : replyingTo?.messageBody || "Message"}
            </Text>
          </View>

          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => {
              setEditingMessageId(null);
              setReplyingTo(null);

              if (editingMessageId) {
                setMessageText("");
              }
            }}
            style={styles.messageContextClose}
          >
            <Ionicons name="close" size={19} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>
      ) : null}

      {mentionSuggestions.length > 0 ? (
        <View
          style={[
            styles.mentionSuggestions,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
            },
          ]}
        >
          <FlatList
            data={mentionSuggestions}
            keyExtractor={(item) => item.userId}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => selectMention(item)}
                style={styles.mentionSuggestionRow}
              >
                {item.avatar ? (
                  <Image
                    source={{ uri: item.avatar, cache: "force-cache" }}
                    style={styles.mentionSuggestionAvatar}
                  />
                ) : (
                  <Image
                    source={FALLBACK_AVATAR}
                    style={styles.mentionSuggestionAvatar}
                  />
                )}
                <View style={styles.mentionSuggestionText}>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.mentionSuggestionName,
                      { color: colors.textPrimary },
                    ]}
                  >
                    {item.name}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.mentionSuggestionUsername,
                      { color: colors.textSecondary },
                    ]}
                  >
                    @{item.username}
                  </Text>
                </View>
              </TouchableOpacity>
            )}
          />
        </View>
      ) : null}

      <View
        style={[
          styles.composer,
          {
            backgroundColor: colors.background,
            borderTopColor: colors.border,
            paddingBottom: 0,
          },
        ]}
      >
        <TouchableOpacity
          activeOpacity={0.75}
          onPress={() => setShowEmojiPicker(true)}
          style={styles.composerIconButton}
        >
          <Ionicons
            name="happy-outline"
            size={24}
            color={colors.textSecondary}
          />
        </TouchableOpacity>

        <View
          style={[
            styles.inputShell,
            {
              backgroundColor: colors.surface,
              borderColor: colors.inputBorder,
            },
          ]}
        >
          <TextInput
            value={messageText}
            onChangeText={(value) => {
              setMessageText(value);

              if (recording && value.trim()) {
                void stopAudioRecording();
              }
            }}
            placeholder="Message room"
            placeholderTextColor={colors.textSecondary}
            multiline
            style={[
              styles.messageInput,
              {
                color: colors.textPrimary,
              },
            ]}
          />

          <TouchableOpacity
            activeOpacity={0.75}
            onPress={openCamera}
            onLongPress={openVideoCamera}
            delayLongPress={420}
            disabled={uploadingImage || videoSending}
            style={styles.cameraInsideInput}
          >
            <Ionicons
              name="camera-outline"
              size={22}
              color={colors.textSecondary}
            />
          </TouchableOpacity>
        </View>

        {messageText.trim() ? (
          <TouchableOpacity
            activeOpacity={0.8}
            disabled={sending || !isMember}
            onPress={() => sendText()}
            style={[
              styles.sendButton,
              {
                backgroundColor:
                  !sending && isMember
                    ? colors.primary
                    : colors.disabledBackground,
              },
            ]}
          >
            <Ionicons
              name="send"
              size={17}
              color={!sending && isMember ? "#FFFFFF" : colors.textSecondary}
            />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            activeOpacity={0.8}
            disabled={!isMember}
            onPress={() => {
              if (recording) {
                void stopAudioRecording();
              } else {
                void startAudioRecording();
              }
            }}
            style={[
              styles.sendButton,
              {
                backgroundColor: recording ? colors.warning : colors.primary,
              },
            ]}
          >
            {recording ? (
              <View style={styles.recordingButtonContent}>
                <Ionicons name="stop" size={14} color="#FFFFFF" />
                <Text style={styles.recordingTimerText}>
                  {`0:${String(recordingSeconds).padStart(2, "0")}`}
                </Text>
              </View>
            ) : (
              <Ionicons name="mic" size={19} color="#FFFFFF" />
            )}
          </TouchableOpacity>
        )}
      </View>
    </View>
  );

  /* ------------------------------------------------------------------------ */
  /* Error state                                                              */
  /* ------------------------------------------------------------------------ */

  if (errorMessage) {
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
        {header}

        <View style={styles.errorContainer}>
          <Ionicons
            name="alert-circle-outline"
            size={52}
            color={colors.warning}
          />

          <Text
            style={[
              styles.errorTitle,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            Unable to open room
          </Text>

          <Text
            style={[
              styles.errorText,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            {errorMessage}
          </Text>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => {
              setErrorMessage("");

              setLoading(true);

              getCurrentUser()
                .then((currentUserId) => {
                  userIdRef.current = currentUserId;

                  startRealtime();

                  return loadRoom(currentUserId);
                })
                .then(() => {
                  setLoading(false);
                })
                .catch((error: any) => {
                  setErrorMessage(
                    error?.message || "Unable to reload the room.",
                  );

                  setLoading(false);
                });
            }}
            style={[
              styles.retryButton,
              {
                backgroundColor: colors.primary,
              },
            ]}
          >
            <Text style={styles.retryButtonText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  /* ------------------------------------------------------------------------ */
  /* Main render                                                              */
  /* ------------------------------------------------------------------------ */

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
      {header}

      {searchBar}

      {loading && !room ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color={colors.primary} />

          <Text
            style={[
              styles.loadingText,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            Loading room…
          </Text>
        </View>
      ) : isMember === false ? (
        <View style={styles.joinContainer}>
          <View
            style={[
              styles.joinIcon,
              {
                backgroundColor: colors.primary,
              },
            ]}
          >
            {roomImage ? (
              <Image
                source={{
                  uri: roomImage,
                  cache: "force-cache",
                }}
                style={styles.joinImage}
              />
            ) : (
              <Ionicons name="chatbubbles" size={36} color="#FFFFFF" />
            )}
          </View>

          <Text
            style={[
              styles.joinTitle,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            {roomName}
          </Text>

          <Text
            style={[
              styles.joinDescription,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            {roomDescription ||
              "Join the room to see the conversation and participate."}
          </Text>

          <TouchableOpacity
            activeOpacity={0.85}
            disabled={sending}
            onPress={joinRoom}
            style={[
              styles.joinButton,
              {
                backgroundColor: colors.primary,
              },
            ]}
          >
            {sending ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <Ionicons name="enter-outline" size={19} color="#FFFFFF" />

                <Text style={styles.joinButtonText}>Join Room</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      ) : (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          keyboardVerticalOffset={0}
        >
          <View style={styles.messageListWrap}>
            <FlatList
              ref={listRef}
              data={messages}
              keyExtractor={(item) => item.id}
              renderItem={renderMessage}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              removeClippedSubviews={false}
              windowSize={7}
              initialNumToRender={20}
              maxToRenderPerBatch={20}
              contentContainerStyle={styles.messagesContent}
              viewabilityConfig={messageViewabilityConfig}
              onViewableItemsChanged={handleViewableMessagesChanged}
              onScroll={handleMessagesScroll}
              onContentSizeChange={() => {
                if (!initialScrollDoneRef.current && messages.length) {
                  initialScrollDoneRef.current = true;
                  requestAnimationFrame(() => {
                    listRef.current?.scrollToEnd({ animated: false });
                  });
                }
              }}
              onMomentumScrollEnd={() => {
                if (floatingDateTimeoutRef.current) {
                  clearTimeout(floatingDateTimeoutRef.current);
                }
                floatingDateTimeoutRef.current = setTimeout(
                  () => setShowFloatingDate(false),
                  500,
                );
              }}
              onScrollToIndexFailed={(info) => {
                setTimeout(() => {
                  listRef.current?.scrollToIndex({
                    index: info.index,
                    animated: true,
                    viewPosition: 0.4,
                  });
                }, 200);
              }}
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
                  <View
                    style={[
                      styles.emptyIcon,
                      {
                        backgroundColor: colors.primary,
                      },
                    ]}
                  >
                    <Ionicons
                      name="chatbubble-ellipses"
                      size={28}
                      color="#FFFFFF"
                    />
                  </View>

                  <Text
                    style={[
                      styles.emptyTitle,
                      {
                        color: colors.textPrimary,
                      },
                    ]}
                  >
                    You’re in the room
                  </Text>

                  <Text
                    style={[
                      styles.emptyText,
                      {
                        color: colors.textSecondary,
                      },
                    ]}
                  >
                    Start the conversation.
                  </Text>
                </View>
              }
            />

            {showJumpToLatest ? (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={jumpToLatest}
                style={[
                  styles.jumpToLatestButton,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name="arrow-down"
                  size={19}
                  color={colors.textPrimary}
                />
              </TouchableOpacity>
            ) : null}

            {showFloatingDate && floatingDateLabel ? (
              <View style={styles.floatingDateWrap}>
                <View
                  style={[
                    styles.floatingDatePill,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.floatingDateText,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {floatingDateLabel}
                  </Text>
                </View>
              </View>
            ) : null}
          </View>

          {searchFeedback ? (
            <View
              style={[
                styles.searchFeedbackPill,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.searchFeedbackPillText,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                {searchFeedback}
              </Text>
            </View>
          ) : null}

          {composer}
        </KeyboardAvoidingView>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* Message actions                                                      */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={!!selectedMessage}
        transparent
        animationType="fade"
        onRequestClose={closeMessageActions}
      >
        <Pressable style={styles.menuBackdrop} onPress={closeMessageActions}>
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[
              styles.messageActionMenu,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            {selectedMessage ? (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.reactionSelectorRow}
                >
                  {[
                    "❤️",
                    "😂",
                    "😮",
                    "😢",
                    "👍",
                    "👏",
                    "🔥",
                    "🙏",
                    "🎉",
                    "😍",
                    "🤔",
                  ].map((reaction) => {
                    const active = (
                      messageReactions[selectedMessage.id] || []
                    ).includes(reaction);
                    return (
                      <TouchableOpacity
                        key={reaction}
                        activeOpacity={0.75}
                        onPress={() => reactToSelectedMessage(reaction)}
                        style={[
                          styles.reactionButton,
                          active && {
                            backgroundColor: colors.disabledBackground,
                          },
                        ]}
                      >
                        <Text style={styles.reactionButtonText}>
                          {reaction}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                <Text
                  numberOfLines={1}
                  style={[
                    styles.menuTitle,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  Message actions
                </Text>

                {selectedMessage.senderId === userIdRef.current &&
                !selectedMessage.isOptimistic ? (
                  <>
                    <MenuOption
                      icon="create-outline"
                      label="Edit"
                      colors={colors}
                      onPress={startMessageEdit}
                    />

                    <MenuOption
                      icon="trash-outline"
                      label="Delete"
                      colors={colors}
                      destructive
                      onPress={deleteMessage}
                    />

                    <View
                      style={[
                        styles.menuDivider,
                        {
                          backgroundColor: colors.divider,
                        },
                      ]}
                    />
                  </>
                ) : null}

                <MenuOption
                  icon="copy-outline"
                  label="Copy"
                  colors={colors}
                  onPress={copyMessage}
                />

                <MenuOption
                  icon="return-down-forward-outline"
                  label="Reply"
                  colors={colors}
                  onPress={startMessageReply}
                />

                <MenuOption
                  icon="arrow-redo-outline"
                  label="Forward"
                  colors={colors}
                  onPress={forwardMessage}
                />
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Menu                                                                */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={showMenu}
        transparent
        animationType="fade"
        onRequestClose={() => setShowMenu(false)}
      >
        <Pressable
          style={styles.menuBackdrop}
          onPress={() => setShowMenu(false)}
        >
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[
              styles.menu,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                top: insets.top + 54,
              },
            ]}
          >
            <Text
              style={[
                styles.menuTitle,
                {
                  color: colors.textPrimary,
                },
              ]}
            >
              Room options
            </Text>

            <MenuOption
              icon="search-outline"
              label="Search"
              colors={colors}
              onPress={() => {
                setShowMenu(false);

                setShowSearch(true);
              }}
            />

            <MenuOption
              icon="people-outline"
              label="View participants"
              colors={colors}
              onPress={() => {
                setShowMenu(false);

                openParticipants();
              }}
            />

            <MenuOption
              icon="play-circle-outline"
              label="Play Chat"
              colors={colors}
              onPress={playChat}
            />

            <MenuOption
              icon="download-outline"
              label="Export Chat"
              colors={colors}
              onPress={() => {
                setShowMenu(false);
                void exportChat();
              }}
            />

            <MenuOption
              icon="call-outline"
              label="Request a call"
              colors={colors}
              onPress={() => {
                setShowMenu(false);
                requestCall("voice");
              }}
            />

            <MenuOption
              icon="information-circle-outline"
              label="Room info"
              colors={colors}
              onPress={() => {
                setShowMenu(false);

                openRoomInfo();
              }}
            />

            <View
              style={[
                styles.menuDivider,
                {
                  backgroundColor: colors.divider,
                },
              ]}
            />

            <MenuOption
              icon="exit-outline"
              label="Leave room"
              colors={colors}
              destructive
              onPress={leaveRoom}
            />
          </Pressable>
        </Pressable>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Play Chat                                                           */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={showPlayChat}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setShowPlayChat(false);
          if (playTimerRef.current) {
            clearInterval(playTimerRef.current);
            playTimerRef.current = null;
          }
        }}
      >
        <Pressable
          style={styles.menuBackdrop}
          onPress={() => {
            setShowPlayChat(false);
            if (playTimerRef.current) {
              clearInterval(playTimerRef.current);
              playTimerRef.current = null;
            }
          }}
        >
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[
              styles.playChatCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.playChatHeader}>
              <Text
                style={[styles.playChatTitle, { color: colors.textPrimary }]}
              >
                Play Chat
              </Text>
              <TouchableOpacity
                onPress={() => {
                  setShowPlayChat(false);
                  if (playTimerRef.current) {
                    clearInterval(playTimerRef.current);
                    playTimerRef.current = null;
                  }
                }}
                style={styles.messageContextClose}
              >
                <Ionicons name="close" size={19} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {messages[playIndex] ? (
              <View
                style={[
                  styles.playChatMessage,
                  { backgroundColor: colors.disabledBackground },
                ]}
              >
                <Text
                  style={[styles.playChatSender, { color: colors.primary }]}
                >
                  {messages[playIndex].senderName}
                </Text>
                <Text
                  style={[styles.playChatBody, { color: colors.textPrimary }]}
                >
                  {messages[playIndex].messageBody ||
                    (messages[playIndex].messageType === "image"
                      ? "[Photo]"
                      : messages[playIndex].messageType === "audio"
                        ? "[Voice message]"
                        : "[Message]")}
                </Text>
                <Text
                  style={[styles.playChatTime, { color: colors.textSecondary }]}
                >
                  {formatTime(messages[playIndex].createdAt)}
                </Text>
              </View>
            ) : null}

            <Text
              style={[styles.playChatProgress, { color: colors.textSecondary }]}
            >
              {messages.length
                ? `${playIndex + 1} / ${messages.length}`
                : "0 / 0"}
            </Text>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Incoming call request                                              */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={!!incomingCallRequest}
        transparent
        animationType="fade"
        onRequestClose={() => setIncomingCallRequest(null)}
      >
        <Pressable
          style={styles.menuBackdrop}
          onPress={() => setIncomingCallRequest(null)}
        >
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[
              styles.callRequestCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.incomingCallIcon}>
              <Ionicons
                name={
                  incomingCallRequest?.callType === "video"
                    ? "videocam"
                    : "call"
                }
                size={22}
                color="#FFFFFF"
              />
            </View>
            <Text style={[styles.menuTitle, { color: colors.textPrimary }]}>
              Incoming room call
            </Text>
            <Text
              style={[styles.callRequestText, { color: colors.textSecondary }]}
            >
              {incomingCallRequest
                ? `${incomingCallRequest.requesterName} requested a ${incomingCallRequest.callType} call.`
                : ""}
            </Text>
            <View style={styles.incomingCallActions}>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => void respondToCallRequest("declined")}
                style={[
                  styles.incomingCallButton,
                  { backgroundColor: colors.disabledBackground },
                ]}
              >
                <Ionicons name="close" size={20} color={colors.textPrimary} />
                <Text
                  style={[
                    styles.incomingCallButtonText,
                    { color: colors.textPrimary },
                  ]}
                >
                  Decline
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => void respondToCallRequest("accepted")}
                style={[
                  styles.incomingCallButton,
                  { backgroundColor: colors.primary },
                ]}
              >
                <Ionicons name="call" size={19} color="#FFFFFF" />
                <Text style={styles.incomingCallButtonTextLight}>Accept</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Call request                                                        */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={callRequestVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setCallRequestVisible(false)}
      >
        <Pressable
          style={styles.menuBackdrop}
          onPress={() => setCallRequestVisible(false)}
        >
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[
              styles.callRequestCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.menuTitle, { color: colors.textPrimary }]}>
              Request a call
            </Text>
            <Text
              style={[styles.callRequestText, { color: colors.textSecondary }]}
            >
              Choose the type of call you want to request from the room.
            </Text>

            {(
              [
                ["voice", "Voice call", "mic-outline"],
                ["phone", "Phone call", "call-outline"],
                ["video", "Video call", "videocam-outline"],
              ] as const
            ).map(([type, label, icon]) => (
              <React.Fragment key={type}>
                <MenuOption
                  icon={icon}
                  label={label}
                  colors={colors}
                  onPress={() => {
                    void requestCall(type);
                  }}
                />
              </React.Fragment>
            ))}

            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => setCallRequestVisible(false)}
              style={styles.callRequestCancel}
            >
              <Text
                style={[
                  styles.callRequestCancelText,
                  { color: colors.primary },
                ]}
              >
                Close
              </Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Emoji picker                                                        */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={showEmojiPicker}
        animationType="slide"
        onRequestClose={() => setShowEmojiPicker(false)}
      >
        <SafeAreaView
          style={[
            styles.emojiScreen,
            {
              backgroundColor: colors.background,
            },
          ]}
        >
          <View
            style={[
              styles.emojiHeader,
              {
                borderBottomColor: colors.border,
              },
            ]}
          >
            <Text
              style={[
                styles.emojiHeaderTitle,
                {
                  color: colors.textPrimary,
                },
              ]}
            >
              Emoji
            </Text>

            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => setShowEmojiPicker(false)}
              style={styles.closeButton}
            >
              <Ionicons name="close" size={22} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <View
            style={[
              styles.emojiCategoryRow,
              {
                borderBottomColor: colors.border,
              },
            ]}
          >
            {(Object.keys(EMOJI_SECTIONS) as EmojiCategory[]).map(
              (category) => {
                const active = category === emojiCategory;

                return (
                  <TouchableOpacity
                    key={category}
                    activeOpacity={0.75}
                    onPress={() => setEmojiCategory(category)}
                    style={[
                      styles.emojiCategoryButton,
                      active && {
                        borderBottomColor: colors.primary,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.emojiCategoryText,
                        {
                          color: active ? colors.primary : colors.textSecondary,
                        },
                      ]}
                    >
                      {category}
                    </Text>
                  </TouchableOpacity>
                );
              },
            )}
          </View>

          <FlatList
            data={EMOJI_SECTIONS[emojiCategory]}
            keyExtractor={(item, index) => `${item}-${index}`}
            numColumns={8}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.emojiGrid}
            renderItem={({ item }) => (
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => {
                  setShowEmojiPicker(false);

                  sendText(item);
                }}
                style={styles.emojiCell}
              >
                <Text style={styles.emojiCellText}>{item}</Text>
              </TouchableOpacity>
            )}
          />
        </SafeAreaView>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Camera capture                                                      */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={showCameraCapture}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={closeCameraCapture}
      >
        <View style={styles.cameraCaptureScreen}>
          <CameraView
            ref={cameraRef}
            style={styles.cameraCaptureView}
            facing={cameraFacing}
            mode={cameraCaptureMode}
            onCameraReady={() => setCameraReady(true)}
            mute={false}
          />

          <View
            style={[
              styles.cameraCaptureHeader,
              { paddingTop: Math.max(insets.top, 12) },
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={closeCameraCapture}
              style={styles.cameraCaptureClose}
            >
              <Ionicons name="close" size={24} color="#FFFFFF" />
            </TouchableOpacity>
            <Text style={styles.cameraCaptureTitle}>
              {cameraCaptureMode === "video" ? "Video" : "Camera"}
            </Text>
            <TouchableOpacity
              activeOpacity={0.8}
              disabled={videoRecording}
              onPress={() =>
                setCameraFacing((current) =>
                  current === "back" ? "front" : "back",
                )
              }
              style={[
                styles.cameraCaptureFlip,
                videoRecording && { opacity: 0.45 },
              ]}
            >
              <Ionicons
                name="camera-reverse-outline"
                size={24}
                color="#FFFFFF"
              />
            </TouchableOpacity>
          </View>

          <View
            style={[
              styles.cameraCaptureBottom,
              { paddingBottom: Math.max(insets.bottom, 18) },
            ]}
          >
            {cameraCaptureMode === "video" ? (
              <>
                <Text style={styles.cameraRecordingHint}>
                  {videoRecording
                    ? `Recording 0:${String(videoRecordingSeconds).padStart(2, "0")}`
                    : "Tap the circle to record"}
                </Text>
                <TouchableOpacity
                  activeOpacity={0.85}
                  disabled={!cameraReady || videoSending}
                  onPress={() => void toggleVideoRecording()}
                  style={[
                    styles.cameraRecordButton,
                    videoRecording && styles.cameraRecordButtonActive,
                    (!cameraReady || videoSending) && { opacity: 0.45 },
                  ]}
                >
                  <View
                    style={
                      videoRecording
                        ? styles.cameraRecordSquare
                        : styles.cameraRecordInner
                    }
                  />
                </TouchableOpacity>
              </>
            ) : (
              <TouchableOpacity
                activeOpacity={0.85}
                disabled={!cameraReady}
                onPress={() => void capturePhotoFromCamera()}
                style={[
                  styles.cameraShutterOuter,
                  !cameraReady && { opacity: 0.45 },
                ]}
              >
                <View style={styles.cameraShutterInner} />
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Camera preview                                                      */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={showCameraPreview}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => {
          if (uploadingImage) {
            return;
          }

          setShowCameraPreview(false);

          setCameraPhoto(null);

          setCameraCaption("");
        }}
      >
        <View style={styles.cameraScreen}>
          <View
            style={[
              styles.cameraHeader,
              {
                paddingTop: Math.max(insets.top, 12),
              },
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.8}
              disabled={uploadingImage}
              onPress={() => {
                setShowCameraPreview(false);

                setCameraPhoto(null);

                setCameraCaption("");
              }}
              style={styles.cameraClose}
            >
              <Ionicons name="close" size={25} color="#FFFFFF" />
            </TouchableOpacity>

            <Text style={styles.cameraTitle}>Preview</Text>

            <View style={styles.cameraSpacer} />
          </View>

          <View style={styles.cameraImageArea}>
            {cameraPhoto ? (
              <Image
                source={{
                  uri: cameraPhoto.uri,
                }}
                style={{
                  width: calculateImageFrame(
                    cameraPhoto.width,
                    cameraPhoto.height,
                    screenWidth - 28,
                    Math.min(screenHeight * 0.64, 680),
                  ).width,

                  height: calculateImageFrame(
                    cameraPhoto.width,
                    cameraPhoto.height,
                    screenWidth - 28,
                    Math.min(screenHeight * 0.64, 680),
                  ).height,
                }}
                resizeMode="contain"
              />
            ) : (
              <ActivityIndicator color="#FFFFFF" />
            )}
          </View>

          <View
            style={[
              styles.cameraBottom,
              {
                paddingBottom: Math.max(insets.bottom, 10),
              },
            ]}
          >
            <View style={styles.cameraCaptionBox}>
              <TextInput
                value={cameraCaption}
                onChangeText={setCameraCaption}
                placeholder="Add a caption"
                placeholderTextColor="#98A2B3"
                multiline
                style={styles.cameraCaptionInput}
              />
            </View>

            <TouchableOpacity
              activeOpacity={0.85}
              disabled={uploadingImage}
              onPress={sendPhoto}
              style={styles.cameraSend}
            >
              {uploadingImage ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Ionicons name="send" size={20} color="#FFFFFF" />
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Full-screen image                                                   */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={!!viewerUrl}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setViewerUrl(null)}
      >
        <View style={styles.viewer}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setViewerUrl(null)}
            style={[
              styles.viewerClose,
              {
                top: Math.max(insets.top, 18),
              },
            ]}
          >
            <Ionicons name="close" size={25} color="#FFFFFF" />
          </TouchableOpacity>

          {viewerUrl ? (
            <Image
              source={{
                uri: viewerUrl,
                cache: "force-cache",
              }}
              style={styles.viewerImage}
              resizeMode="contain"
            />
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

/* -------------------------------------------------------------------------- */
/* Menu option                                                                */
/* -------------------------------------------------------------------------- */

function MenuOption({
  icon,
  label,
  colors,
  onPress,
  destructive = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  colors: ThemeColors;
  onPress: () => void;
  destructive?: boolean;
}) {
  return (
    <TouchableOpacity
      activeOpacity={0.75}
      onPress={onPress}
      style={styles.menuOption}
    >
      <View
        style={[
          styles.menuIcon,
          {
            backgroundColor: destructive
              ? "#FEF3F2"
              : colors.disabledBackground,
          },
        ]}
      >
        <Ionicons
          name={icon}
          size={19}
          color={destructive ? "#D92D20" : colors.textSecondary}
        />
      </View>

      <Text
        style={[
          styles.menuOptionText,
          {
            color: destructive ? "#D92D20" : colors.textPrimary,
          },
        ]}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

/* -------------------------------------------------------------------------- */
/* Styles                                                                     */
/* -------------------------------------------------------------------------- */

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },

  flex: {
    flex: 1,
  },

  header: {
    minHeight: 62,
    paddingHorizontal: 6,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  headerButton: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },

  roomIdentity: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
  },

  roomHeaderImage: {
    width: 42,
    height: 42,
    borderRadius: 12,
  } as ImageStyle,

  roomHeaderIcon: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },

  roomHeaderText: {
    flex: 1,
    minWidth: 0,
    marginLeft: 9,
  },

  roomTitleRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  roomTitle: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: "800",
  },

  livePill: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: 7,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: "#ECFDF3",
  },

  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 4,
    backgroundColor: "#16A34A",
  },

  liveText: {
    color: "#15803D",
    fontSize: 8,
    fontWeight: "900",
  },

  participantText: {
    marginTop: 2,
    fontSize: 11,
    fontWeight: "500",
  },

  /* Search */

  inlineSearchBar: {
    minHeight: 55,
    paddingHorizontal: 7,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  searchBackButton: {
    width: 38,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },

  inlineSearchInputWrap: {
    flex: 1,
    height: 42,
    paddingHorizontal: 10,
    borderRadius: 13,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
  },

  inlineSearchInput: {
    flex: 1,
    height: 42,
    marginLeft: 7,
    fontSize: 13,
  },

  searchPosition: {
    fontSize: 11,
    fontWeight: "600",
  },

  searchArrowButton: {
    width: 37,
    height: 37,
    marginLeft: 5,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },

  searchFeedbackPill: {
    alignSelf: "center",
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },

  searchFeedbackPillText: {
    fontSize: 10,
    fontWeight: "600",
  },

  /* Messages */

  messagesContent: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 16,
  },

  messageRow: {
    width: "100%",
    marginVertical: 4,
    flexDirection: "row",
  },

  messageRowOwn: {
    justifyContent: "flex-end",
  },

  messageRowOther: {
    justifyContent: "flex-start",
  },

  avatarButton: {
    width: 31,
    height: 31,
    marginTop: 18,
    marginRight: 8,
    borderRadius: 16,
    overflow: "hidden",
  },

  avatarImage: {
    width: "100%",
    height: "100%",
    borderRadius: 16,
  } as ImageStyle,

  messageColumn: {
    maxWidth: "82%",
    alignItems: "flex-start",
  },

  messageColumnOwn: {
    alignItems: "flex-end",
  },

  senderName: {
    maxWidth: 220,
    marginBottom: 3,
    fontSize: 10,
    fontWeight: "700",
  },

  senderMetaRow: {
    maxWidth: 260,
    marginBottom: 3,
    flexDirection: "row",
    alignItems: "center",
  },

  senderUsername: {
    marginLeft: 5,
    fontSize: 9,
    fontWeight: "600",
  },

  textBubble: {
    maxWidth: 290,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 17,
    borderWidth: 1,
  },

  textBubbleOwn: {
    borderBottomRightRadius: 5,
  },

  textBubbleOther: {
    borderBottomLeftRadius: 5,
  },

  messageText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "500",
  },

  messageTime: {
    marginTop: 3,
    paddingHorizontal: 3,
    fontSize: 9,
    fontWeight: "500",
  },

  messageReactionSummary: {
    marginTop: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
    flexDirection: "row",
    alignSelf: "flex-start",
    borderRadius: 999,
    backgroundColor: "rgba(127,127,127,0.10)",
  },

  messageReactionSummaryText: {
    marginRight: 2,
    fontSize: 11,
  },

  dateSeparatorRow: {
    width: "100%",
    marginVertical: 8,
    alignItems: "center",
  },

  dateSeparatorPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(127,127,127,0.10)",
  },

  dateSeparatorText: {
    fontSize: 10,
    fontWeight: "700",
    color: "#667085",
  },

  /* Images */

  imageBubble: {
    overflow: "hidden",
    borderRadius: 16,
    borderWidth: 1,
  },

  imageBubbleOwn: {
    borderBottomRightRadius: 5,
  },

  messageImage: {
    backgroundColor: "#EEF2F6",
  } as ImageStyle,

  imagePlaceholder: {
    alignItems: "center",
    justifyContent: "center",
  },

  imageCaption: {
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "500",
  },

  replyPreviewInBubble: {
    maxWidth: 240,
    minWidth: 120,
    marginBottom: 7,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 9,
    borderLeftWidth: 3,
  },

  replyPreviewInImageBubble: {
    margin: 7,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 9,
    borderLeftWidth: 3,
  },

  replyPreviewEmoji: {
    maxWidth: 240,
    marginBottom: 5,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 9,
    borderLeftWidth: 3,
  },

  replyPreviewName: {
    fontSize: 10,
    fontWeight: "800",
  },

  replyPreviewBody: {
    marginTop: 2,
    fontSize: 10,
    fontWeight: "500",
  },

  /* Composer */

  composer: {
    minHeight: 62,
    paddingHorizontal: 6,
    paddingTop: 7,
    flexDirection: "row",
    alignItems: "flex-end",
    borderTopWidth: StyleSheet.hairlineWidth,
  },

  composerIconButton: {
    width: 39,
    height: 43,
    alignItems: "center",
    justifyContent: "center",
  },

  inputShell: {
    flex: 1,
    minHeight: 44,
    maxHeight: 110,
    borderRadius: 22,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "flex-end",
  },

  messageInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 104,
    paddingLeft: 14,
    paddingRight: 4,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 19,
  },

  cameraInsideInput: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },

  sendButton: {
    width: 42,
    height: 42,
    marginLeft: 5,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
  },

  recordingButtonContent: {
    alignItems: "center",
    justifyContent: "center",
  },

  recordingTimerText: {
    marginTop: 1,
    color: "#FFFFFF",
    fontSize: 7,
    fontWeight: "800",
  },

  mentionSuggestions: {
    position: "absolute",
    left: 47,
    right: 48,
    bottom: 62,
    maxHeight: 220,
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
    elevation: 10,
    zIndex: 50,
  },

  mentionSuggestionRow: {
    minHeight: 48,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
  },

  mentionSuggestionAvatar: {
    width: 31,
    height: 31,
    borderRadius: 16,
  },

  mentionSuggestionText: {
    flex: 1,
    marginLeft: 9,
  },

  mentionSuggestionName: {
    fontSize: 12,
    fontWeight: "700",
  },

  mentionSuggestionUsername: {
    marginTop: 1,
    fontSize: 10,
    fontWeight: "500",
  },

  /* Loading / empty */

  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },

  loadingText: {
    marginTop: 8,
    fontSize: 13,
    fontWeight: "600",
  },

  emptyContainer: {
    alignItems: "center",
    paddingTop: 110,
    paddingHorizontal: 40,
  },

  emptyIcon: {
    width: 60,
    height: 60,
    marginBottom: 15,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },

  emptyTitle: {
    fontSize: 17,
    fontWeight: "800",
  },

  emptyText: {
    marginTop: 6,
    fontSize: 13,
    fontWeight: "500",
  },

  /* Join */

  joinContainer: {
    flex: 1,
    paddingHorizontal: 34,
    alignItems: "center",
    justifyContent: "center",
  },

  joinIcon: {
    width: 96,
    height: 96,
    marginBottom: 20,
    borderRadius: 28,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },

  joinImage: {
    width: "100%",
    height: "100%",
  } as ImageStyle,

  joinTitle: {
    fontSize: 22,
    fontWeight: "800",
    textAlign: "center",
  },

  joinDescription: {
    marginTop: 8,
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
  },

  joinButton: {
    minWidth: 160,
    height: 48,
    marginTop: 22,
    paddingHorizontal: 22,
    borderRadius: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },

  joinButtonText: {
    marginLeft: 8,
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
  },

  /* Message actions */

  messageListWrap: {
    flex: 1,
    position: "relative",
  },

  floatingDateWrap: {
    position: "absolute",
    top: 10,
    left: 0,
    right: 0,
    alignItems: "center",
    pointerEvents: "none",
  },

  floatingDatePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    elevation: 4,
  },

  floatingDateText: {
    fontSize: 10,
    fontWeight: "700",
  },

  reactionSelectorRow: {
    paddingHorizontal: 8,
    paddingBottom: 6,
  },

  reactionButton: {
    width: 38,
    height: 38,
    marginHorizontal: 3,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },

  reactionButtonText: {
    fontSize: 21,
  },

  audioBubble: {
    minWidth: 172,
    minHeight: 55,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 17,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
  },

  audioIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(127,127,127,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },

  audioMeta: {
    marginLeft: 8,
  },

  audioTitle: {
    fontSize: 12,
    fontWeight: "700",
  },

  audioDuration: {
    marginTop: 2,
    fontSize: 10,
    fontWeight: "600",
  },

  audioTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minWidth: 118,
  },

  audioProgressTrack: {
    height: 3,
    borderRadius: 2,
    marginTop: 5,
    overflow: "hidden",
  },

  audioProgressFill: {
    height: "100%",
    borderRadius: 2,
  },

  playChatCard: {
    position: "absolute",
    left: 18,
    right: 18,
    top: "24%",
    paddingBottom: 10,
    borderRadius: 18,
    borderWidth: 1,
    elevation: 10,
  },

  playChatHeader: {
    minHeight: 52,
    paddingLeft: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  playChatTitle: {
    fontSize: 15,
    fontWeight: "800",
  },

  playChatMessage: {
    marginHorizontal: 14,
    padding: 13,
    borderRadius: 14,
  },

  playChatSender: {
    fontSize: 11,
    fontWeight: "800",
  },

  playChatBody: {
    marginTop: 6,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "500",
  },

  playChatTime: {
    marginTop: 7,
    fontSize: 9,
    fontWeight: "600",
  },

  playChatProgress: {
    marginTop: 9,
    textAlign: "center",
    fontSize: 10,
    fontWeight: "600",
  },

  callRequestCard: {
    position: "absolute",
    left: 18,
    right: 18,
    top: "18%",
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 1,
    elevation: 10,
  },

  callRequestText: {
    marginHorizontal: 15,
    marginBottom: 5,
    fontSize: 12,
    lineHeight: 18,
  },

  callRequestCancel: {
    minHeight: 46,
    alignItems: "center",
    justifyContent: "center",
  },

  callRequestCancelText: {
    fontSize: 13,
    fontWeight: "800",
  },

  messageActionMenu: {
    position: "absolute",
    left: 10,
    right: 10,
    bottom: 12,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 1,
    elevation: 8,
  },

  messageContextBar: {
    minHeight: 53,
    paddingHorizontal: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
  },

  messageContextText: {
    flex: 1,
    minWidth: 0,
    marginLeft: 9,
  },

  messageContextTitle: {
    fontSize: 11,
    fontWeight: "800",
  },

  messageContextBody: {
    marginTop: 2,
    fontSize: 11,
    fontWeight: "500",
  },

  messageContextClose: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },

  /* Menu */

  menuBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.36)",
  },

  menu: {
    position: "absolute",
    right: 10,
    width: 245,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 1,
    elevation: 8,
  },

  menuTitle: {
    paddingHorizontal: 15,
    paddingTop: 8,
    paddingBottom: 9,
    fontSize: 13,
    fontWeight: "800",
  },

  menuOption: {
    minHeight: 51,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
  },

  menuIcon: {
    width: 34,
    height: 34,
    marginRight: 10,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },

  menuOptionText: {
    fontSize: 14,
    fontWeight: "600",
  },

  menuDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 12,
    marginVertical: 5,
  },

  /* Emoji */

  emojiScreen: {
    flex: 1,
  },

  emojiHeader: {
    minHeight: 58,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  emojiHeaderTitle: {
    fontSize: 18,
    fontWeight: "800",
  },

  closeButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },

  emojiCategoryRow: {
    minHeight: 46,
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  emojiCategoryButton: {
    flex: 1,
    minHeight: 46,
    alignItems: "center",
    justifyContent: "center",
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },

  emojiCategoryText: {
    fontSize: 11,
    fontWeight: "700",
  },

  emojiGrid: {
    paddingTop: 10,
    paddingBottom: 20,
  },

  emojiCell: {
    width: "12.5%",
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },

  emojiCellText: {
    fontSize: 29,
  },

  emojiMessage: {
    alignItems: "center",
    justifyContent: "center",
  },

  largeEmoji: {
    fontSize: 48,
    lineHeight: 56,
  },

  videoBubble: {
    overflow: "hidden",
    minHeight: 190,
    borderWidth: 1,
    borderRadius: 15,
  },

  videoMessageView: {
    width: "100%",
    height: 190,
    backgroundColor: "#000000",
  },

  videoPlaceholder: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: 15,
  },

  jumpToLatestButton: {
    position: "absolute",
    right: 14,
    bottom: 14,
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
    shadowOpacity: 0.12,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
  },

  incomingCallIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    marginBottom: 10,
    backgroundColor: "#2563EB",
  },

  incomingCallActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
  },

  incomingCallButton: {
    flex: 1,
    minHeight: 46,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 7,
  },

  incomingCallButtonText: {
    fontSize: 14,
    fontWeight: "800",
  },

  incomingCallButtonTextLight: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
  },

  /* Camera capture */

  cameraCaptureScreen: {
    flex: 1,
    backgroundColor: "#000000",
  },

  cameraCaptureView: {
    flex: 1,
  },

  cameraCaptureHeader: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    minHeight: 66,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  cameraCaptureClose: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.36)",
  },

  cameraCaptureFlip: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.36)",
  },

  cameraCaptureTitle: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "800",
  },

  cameraCaptureBottom: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 10,
    alignItems: "center",
  },

  cameraRecordingHint: {
    marginBottom: 12,
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },

  cameraRecordButton: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 5,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.18)",
  },

  cameraRecordButtonActive: {
    backgroundColor: "rgba(220,38,38,0.22)",
  },

  cameraRecordInner: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: "#EF4444",
  },

  cameraRecordSquare: {
    width: 26,
    height: 26,
    borderRadius: 6,
    backgroundColor: "#EF4444",
  },

  cameraShutterOuter: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 5,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.18)",
  },

  cameraShutterInner: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: "#FFFFFF",
  },

  /* Camera */

  cameraScreen: {
    flex: 1,
    backgroundColor: "#000000",
  },

  cameraHeader: {
    minHeight: 60,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  cameraClose: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.10)",
  },

  cameraTitle: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "800",
  },

  cameraSpacer: {
    width: 42,
    height: 42,
  },

  cameraImageArea: {
    flex: 1,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },

  cameraBottom: {
    paddingHorizontal: 12,
    paddingTop: 10,
    flexDirection: "row",
    alignItems: "flex-end",
  },

  cameraCaptionBox: {
    flex: 1,
    minHeight: 46,
    maxHeight: 100,
    paddingHorizontal: 15,
    borderRadius: 23,
    justifyContent: "center",
    backgroundColor: "#1D2939",
  },

  cameraCaptionInput: {
    minHeight: 44,
    maxHeight: 90,
    paddingVertical: 9,
    color: "#FFFFFF",
    fontSize: 14,
  },

  cameraSend: {
    width: 46,
    height: 46,
    marginLeft: 8,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#2563EB",
  },

  /* Viewer */

  viewer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#000000",
  },

  viewerImage: {
    width: "100%",
    height: "100%",
  } as ImageStyle,

  viewerClose: {
    position: "absolute",
    right: 14,
    zIndex: 10,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
  },

  /* Error */

  errorContainer: {
    flex: 1,
    paddingHorizontal: 30,
    alignItems: "center",
    justifyContent: "center",
  },

  errorTitle: {
    marginTop: 14,
    fontSize: 20,
    fontWeight: "800",
    textAlign: "center",
  },

  errorText: {
    marginTop: 8,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },

  retryButton: {
    minWidth: 130,
    height: 45,
    marginTop: 20,
    paddingHorizontal: 22,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },

  retryButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
  },
});
