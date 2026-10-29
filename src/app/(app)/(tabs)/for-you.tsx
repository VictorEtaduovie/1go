import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import * as Clipboard from "expo-clipboard";
import * as ExpoLinking from "expo-linking";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";

import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";

const FALLBACK_AVATAR = require("@/assets/images/icon.png");
const PROFILE_BUCKET = "profile-media";
const ROOM_BUCKET = "room-media";
const SIGNED_URL_SECONDS = 60 * 60;
const MAX_FEED_POSTS = 60;

type FeedTab = "forYou" | "following";

type Room = {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  people: number;
  status: string;
  visibility: string;
  isMember?: boolean;
};

type Post = {
  id: string;
  authorType: "person" | "organization";
  authorId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  verified: boolean;
  time: string;
  createdAt: string;
  text: string;
  mediaUrl: string | null;
  mediaPath: string | null;
  mediaType: string | null;
  likes: number;
  comments: number;
  shares: number;
  likedByMe: boolean;
  room: Room | null;
  roomId: string | null;
  topicId: string | null;
  score: number;
};

type CommentItem = {
  id: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorUsername: string | null;
  avatarUrl: string | null;
  body: string;
  createdAt: string;
  parentCommentId: string | null;
  likes: number;
  likedByMe: boolean;
};

type CommentNode = CommentItem & { children: CommentNode[] };
type ShareDestinationMode = "menu" | "room" | "message";
type DirectShareTarget = {
  chatId: string;
  userId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

type ForYouActionSheetState =
  | { kind: "post-options"; post: Post }
  | { kind: "delete-post-confirm"; post: Post }
  | { kind: "comment-options"; comment: CommentItem }
  | { kind: "delete-comment-confirm"; comment: CommentItem }
  | { kind: "report-post"; post: Post }
  | { kind: "report-comment"; comment: CommentItem }
  | null;

const forYouCache = new Map<
  string,
  {
    posts: Post[];
    avatarUrl: string | null;
    liveRooms: Room[];
    cachedAt: number;
  }
>();

type ProfileRow = {
  id: string;
  display_name: string | null;
  username: string | null;
  profile_photo_url: string | null;
  status?: string | null;
};

type OrganizationRow = {
  id: string;
  name: string;
  username: string | null;
  logo_url: string | null;
  is_verified: boolean | null;
  status?: string | null;
};

type RawRoom = Record<string, any>;
type RawPost = Record<string, any>;

function safeString(value: unknown, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback;
}

function parseDate(value: unknown) {
  const text = safeString(value);
  if (!text) return 0;
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function formatRelativeTime(value: string) {
  const timestamp = parseDate(value);
  if (!timestamp) return "";
  const diff = Math.max(0, Date.now() - timestamp);
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (seconds < 45) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (hours < 24) return `${hours}h`;
  if (days < 7) return `${days}d`;
  return new Date(timestamp).toLocaleDateString([], {
    day: "numeric",
    month: "short",
  });
}

function getProfileName(profile?: ProfileRow | null) {
  return (
    safeString(profile?.display_name) ||
    safeString(profile?.username) ||
    "1Go User"
  );
}

function getUsername(value?: string | null) {
  const username = safeString(value).replace(/^@+/, "");
  return username ? `@${username}` : null;
}

function normalizeStoragePath(bucket: string, value: string) {
  if (!value) return "";
  const publicMarker = `/storage/v1/object/public/${bucket}/`;
  const signMarker = `/storage/v1/object/sign/${bucket}/`;
  if (value.includes(publicMarker))
    return decodeURIComponent(value.split(publicMarker)[1] || "");
  if (value.includes(signMarker))
    return decodeURIComponent(value.split(signMarker)[1]?.split("?")[0] || "");
  return value.replace(/^\/+/, "");
}

async function resolvePrivateUrl(
  bucket: string,
  value: string | null | undefined,
) {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  const path = normalizeStoragePath(bucket, value);
  if (!path) return null;
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

function roomFromRow(
  row: RawRoom | null | undefined,
  imageUrl: string | null,
): Room | null {
  if (!row?.id) return null;
  return {
    id: String(row.id),
    name: safeString(row.name, "Room"),
    description: safeString(row.description) || null,
    imageUrl,
    people: Number(row.current_participants ?? 0) || 0,
    status: safeString(row.status, "active"),
    visibility: safeString(row.visibility, "public"),
  };
}

function buildCommentTree(rows: CommentItem[]) {
  const byId = new Map<string, CommentNode>();
  const roots: CommentNode[] = [];
  rows.forEach((row) => byId.set(row.id, { ...row, children: [] }));
  rows.forEach((row) => {
    const node = byId.get(row.id);
    if (!node) return;
    if (row.parentCommentId && byId.has(row.parentCommentId))
      byId.get(row.parentCommentId)!.children.push(node);
    else roots.push(node);
  });
  return roots;
}

function PostVideo({ uri, colors }: { uri: string; colors: ThemeColors }) {
  const player = useVideoPlayer(uri);
  return (
    <View
      style={[styles.postMedia, { backgroundColor: colors.disabledBackground }]}
    >
      <VideoView
        player={player}
        style={styles.postVideo}
        contentFit="cover"
        nativeControls
      />
    </View>
  );
}

function LiveRoomCard({ room, colors }: { room: Room; colors: ThemeColors }) {
  const [imageFailed, setImageFailed] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${room.name}`}
      onPress={() => router.push(`/(app)/room-chat/${room.id}`)}
      style={({ pressed }) => [
        styles.liveRoomCard,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          opacity: pressed ? 0.88 : 1,
        },
      ]}
    >
      <Image
        source={
          room.imageUrl && !imageFailed
            ? { uri: room.imageUrl }
            : FALLBACK_AVATAR
        }
        onError={() => setImageFailed(true)}
        style={styles.liveRoomImage}
        resizeMode="cover"
        fadeDuration={0}
      />
      <View style={styles.liveRoomOverlay} />
      <View style={styles.liveRoomText}>
        <Text numberOfLines={1} style={styles.liveRoomName}>
          {room.name}
        </Text>
        <Text style={styles.liveRoomPeople}>
          {room.people} {room.people === 1 ? "person" : "people"}
        </Text>
      </View>
    </Pressable>
  );
}

function ShareOption({
  icon,
  title,
  description,
  colors,
  disabled,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  description: string;
  colors: ThemeColors;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.shareOption,
        {
          backgroundColor: pressed ? colors.background : colors.surface,
          borderColor: colors.border,
          opacity: disabled ? 0.55 : 1,
        },
      ]}
    >
      <View
        style={[styles.shareOptionIcon, { backgroundColor: colors.background }]}
      >
        <Ionicons name={icon} size={21} color={colors.primary} />
      </View>
      <View style={styles.shareOptionTextWrap}>
        <Text style={[styles.shareOptionTitle, { color: colors.textPrimary }]}>
          {title}
        </Text>
        <Text
          style={[
            styles.shareOptionDescription,
            { color: colors.textSecondary },
          ]}
        >
          {description}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
    </Pressable>
  );
}

function ShareEmptyState({
  icon,
  title,
  text,
  colors,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  text: string;
  colors: ThemeColors;
}) {
  return (
    <View style={styles.shareEmptyState}>
      <View
        style={[styles.shareEmptyIcon, { backgroundColor: colors.background }]}
      >
        <Ionicons name={icon} size={25} color={colors.textSecondary} />
      </View>
      <Text style={[styles.shareEmptyTitle, { color: colors.textPrimary }]}>
        {title}
      </Text>
      <Text style={[styles.shareEmptyText, { color: colors.textSecondary }]}>
        {text}
      </Text>
    </View>
  );
}

function PostCard({
  post,
  colors,
  horizontalPadding,
  onLike,
  onComment,
  onShare,
  onOptions,
}: {
  post: Post;
  colors: ThemeColors;
  horizontalPadding: number;
  onLike: () => void;
  onComment: () => void;
  onShare: () => void;
  onOptions: () => void;
}) {
  const openAuthor = () => {
    if (post.authorType === "organization") {
      router.push({
        pathname: "/(app)/organization-profile",
        params: { id: post.authorId },
      });
      return;
    }
    router.push({
      pathname: "/(app)/profile/[id]",
      params: { id: post.authorId },
    });
  };
  return (
    <View
      style={[
        styles.post,
        { backgroundColor: colors.surface, borderBottomColor: colors.divider },
      ]}
    >
      <View
        style={[styles.postHeader, { paddingHorizontal: horizontalPadding }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${post.name}`}
          onPress={openAuthor}
          style={[
            styles.postAvatar,
            { backgroundColor: colors.background, borderColor: colors.border },
          ]}
        >
          <Image
            source={post.avatarUrl ? { uri: post.avatarUrl } : FALLBACK_AVATAR}
            style={styles.postAvatarImage}
            resizeMode="cover"
            fadeDuration={0}
          />
        </Pressable>
        <Pressable onPress={openAuthor} style={styles.postIdentity}>
          <View style={styles.postNameRow}>
            <Text
              numberOfLines={1}
              style={[styles.postName, { color: colors.textPrimary }]}
            >
              {post.name}
            </Text>
            {post.verified ? (
              <View
                style={[
                  styles.verifiedCircle,
                  { backgroundColor: colors.primary },
                ]}
              >
                <Ionicons name="checkmark" size={10} color="#FFFFFF" />
              </View>
            ) : null}
          </View>
          <Text style={[styles.postMeta, { color: colors.textSecondary }]}>
            {post.username || "1Go"} · {post.time}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Post options"
          hitSlop={10}
          style={styles.postMenu}
          onPress={onOptions}
        >
          <Ionicons
            name="ellipsis-horizontal"
            size={20}
            color={colors.textSecondary}
          />
        </Pressable>
      </View>
      {post.text ? (
        <View style={{ paddingHorizontal: horizontalPadding }}>
          <Text style={[styles.postText, { color: colors.textPrimary }]}>
            {post.text}
          </Text>
        </View>
      ) : null}
      {post.mediaUrl && post.mediaType?.toLowerCase().startsWith("video") ? (
        <PostVideo uri={post.mediaUrl} colors={colors} />
      ) : post.mediaUrl ? (
        <Image
          source={{ uri: post.mediaUrl }}
          style={[
            styles.postMedia,
            {
              marginHorizontal: horizontalPadding,
              backgroundColor: colors.background,
            },
          ]}
          resizeMode="cover"
          fadeDuration={0}
        />
      ) : null}
      {post.room ? (
        <View style={{ paddingHorizontal: horizontalPadding, paddingTop: 11 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${post.room.name}`}
            onPress={() => router.push(`/(app)/room-chat/${post.room!.id}`)}
            style={({ pressed }) => [
              styles.roomAction,
              { backgroundColor: colors.primary, opacity: pressed ? 0.9 : 1 },
            ]}
          >
            <Ionicons name="chatbubbles-outline" size={17} color="#FFFFFF" />
            <Text style={styles.roomActionText}>
              {post.room.isMember || post.room.status !== "active"
                ? "Open Room"
                : "Join Room"}
            </Text>
          </Pressable>
        </View>
      ) : null}
      <View
        style={[styles.engagementRow, { paddingHorizontal: horizontalPadding }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={post.likedByMe ? "Unlike post" : "Like post"}
          onPress={onLike}
          hitSlop={5}
          style={styles.engagementButton}
        >
          <Ionicons
            name={post.likedByMe ? "heart" : "heart-outline"}
            size={21}
            color={post.likedByMe ? colors.primary : colors.textSecondary}
          />
          <Text
            style={[
              styles.engagementCount,
              { color: post.likedByMe ? colors.primary : colors.textSecondary },
            ]}
          >
            {post.likes}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Comments"
          onPress={onComment}
          hitSlop={5}
          style={styles.engagementButton}
        >
          <Ionicons
            name="chatbubble-outline"
            size={19}
            color={colors.textSecondary}
          />
          <Text
            style={[styles.engagementCount, { color: colors.textSecondary }]}
          >
            {post.comments}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share post"
          onPress={onShare}
          hitSlop={5}
          style={styles.shareButton}
        >
          <Ionicons
            name="share-social-outline"
            size={19}
            color={colors.textSecondary}
          />
          {post.shares > 0 ? (
            <Text style={[styles.shareCount, { color: colors.textSecondary }]}>
              {post.shares}
            </Text>
          ) : null}
        </Pressable>
      </View>
    </View>
  );
}

function CommentNodeView({
  node,
  depth,
  colors,
  currentUserId,
  onReply,
  onLike,
  onOptions,
}: {
  node: CommentNode;
  depth: number;
  colors: ThemeColors;
  currentUserId: string | null;
  onReply: (comment: CommentItem) => void;
  onLike: (comment: CommentItem) => void;
  onOptions: (comment: CommentItem) => void;
}) {
  const indentation = Math.min(72, depth * 18);
  return (
    <View
      style={{ paddingLeft: indentation, paddingRight: 2, marginBottom: 14 }}
    >
      <Pressable onLongPress={() => onLike(node)} style={styles.commentRow}>
        <Image
          source={node.avatarUrl ? { uri: node.avatarUrl } : FALLBACK_AVATAR}
          style={styles.commentAvatar}
          resizeMode="cover"
          fadeDuration={0}
        />
        <View
          style={[
            styles.commentBubble,
            { backgroundColor: colors.background, borderColor: colors.border },
          ]}
        >
          <View style={styles.commentAuthorRow}>
            <Text
              numberOfLines={1}
              style={[styles.commentAuthor, { color: colors.textPrimary }]}
            >
              {node.authorName}
            </Text>
            {node.authorUsername ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.commentUsername,
                  { color: colors.textSecondary },
                ]}
              >
                @{node.authorUsername}
              </Text>
            ) : null}
          </View>
          <Text style={[styles.commentBody, { color: colors.textPrimary }]}>
            {node.body}
          </Text>
          <View style={styles.commentBottomRow}>
            <Text style={[styles.commentTime, { color: colors.textSecondary }]}>
              {new Date(node.createdAt).toLocaleDateString([], {
                day: "numeric",
                month: "short",
              })}
            </Text>
            <View style={{ flex: 1 }} />
            <Pressable
              onPress={() => onLike(node)}
              hitSlop={6}
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginRight: 10,
              }}
            >
              <Ionicons
                name={node.likedByMe ? "heart" : "heart-outline"}
                size={14}
                color={node.likedByMe ? colors.primary : colors.textSecondary}
              />
              <Text
                style={{
                  marginLeft: 4,
                  fontSize: 12,
                  color: node.likedByMe ? colors.primary : colors.textSecondary,
                }}
              >
                {node.likes}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => onReply(node)}
              hitSlop={6}
              style={styles.commentReplyButton}
            >
              <Ionicons
                name="return-down-forward-outline"
                size={14}
                color={colors.primary}
              />
              <Text
                style={[styles.commentReplyText, { color: colors.primary }]}
              >
                Reply
              </Text>
            </Pressable>
            <Pressable
              onPress={() => onOptions(node)}
              hitSlop={8}
              style={{ marginLeft: 8, padding: 2 }}
            >
              <Ionicons
                name="ellipsis-horizontal"
                size={16}
                color={colors.textSecondary}
              />
            </Pressable>
          </View>
        </View>
      </Pressable>
      {node.children.map((child) => (
        <CommentNodeView
          key={child.id}
          node={child}
          depth={depth + 1}
          colors={colors}
          currentUserId={currentUserId}
          onReply={onReply}
          onLike={onLike}
          onOptions={onOptions}
        />
      ))}
    </View>
  );
}

function ProfileActionOption({
  icon,
  title,
  description,
  colors,
  danger = false,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  description: string;
  colors: ThemeColors;
  danger?: boolean;
  onPress: () => void;
}) {
  const dangerColor = "#DC2626";
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.profileActionOption,
        {
          backgroundColor: pressed
            ? colors.disabledBackground
            : colors.background,
          borderColor: colors.border,
          opacity: pressed ? 0.88 : 1,
        },
      ]}
    >
      <View
        style={[
          styles.profileActionOptionIcon,
          { backgroundColor: danger ? "rgba(220,38,38,0.10)" : colors.surface },
        ]}
      >
        <Ionicons
          name={icon}
          size={20}
          color={danger ? dangerColor : colors.primary}
        />
      </View>
      <View style={styles.profileActionOptionTextWrap}>
        <Text
          style={[
            styles.profileActionOptionTitle,
            { color: danger ? dangerColor : colors.textPrimary },
          ]}
        >
          {title}
        </Text>
        <Text
          style={[
            styles.profileActionOptionDescription,
            { color: colors.textSecondary },
          ]}
        >
          {description}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={17} color={colors.textSecondary} />
    </Pressable>
  );
}

function CommentSheet({
  visible,
  post,
  comments,
  loading,
  submitting,
  commentText,
  replyTarget,
  editingCommentId,
  currentUserId,
  colors,
  commentKeyboardVisible,
  bottomInset,
  inputRef,
  onClose,
  onChangeText,
  onSubmit,
  onReply,
  onCancelReply,
  onLike,
  onOptions,
}: {
  visible: boolean;
  post: Post | null;
  comments: CommentItem[];
  loading: boolean;
  submitting: boolean;
  commentText: string;
  replyTarget: CommentItem | null;
  editingCommentId: string | null;
  currentUserId: string | null;
  colors: ThemeColors;
  commentKeyboardVisible: boolean;
  bottomInset: number;
  inputRef: React.RefObject<TextInput | null>;
  onClose: () => void;
  onChangeText: (value: string) => void;
  onSubmit: () => void;
  onReply: (comment: CommentItem) => void;
  onCancelReply: () => void;
  onLike: (comment: CommentItem) => void;
  onOptions: (comment: CommentItem) => void;
}) {
  const tree = useMemo(() => buildCommentTree(comments), [comments]);
  const canSubmit = Boolean(commentText.trim()) && !submitting;
  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      statusBarTranslucent={Platform.OS === "android"}
      navigationBarTranslucent={Platform.OS === "android"}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.commentModalRoot}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={0}
      >
        <Pressable style={styles.commentModalBackdrop} onPress={onClose} />
        <View
          style={[
            styles.commentSheet,
            {
              backgroundColor: colors.surface,
              minHeight: 0,
              paddingBottom: commentKeyboardVisible
                ? 4
                : Math.max(bottomInset, 8),
            },
          ]}
        >
          <View
            style={[
              styles.commentSheetHandle,
              { backgroundColor: colors.border },
            ]}
          />
          <View
            style={[
              styles.commentSheetHeader,
              { borderBottomColor: colors.divider },
            ]}
          >
            <View style={styles.commentSheetTitleWrap}>
              <Text
                style={[
                  styles.commentSheetTitle,
                  { color: colors.textPrimary },
                ]}
              >
                Comments
              </Text>
              <Text
                numberOfLines={1}
                style={[
                  styles.commentSheetSubtitle,
                  { color: colors.textSecondary },
                ]}
              >
                {post ? post.name : "Continue the conversation"}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close comments"
            >
              <Ionicons name="close" size={24} color={colors.textSecondary} />
            </Pressable>
          </View>
          <ScrollView
            style={styles.commentList}
            contentContainerStyle={styles.commentListContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={
              Platform.OS === "ios" ? "interactive" : "on-drag"
            }
          >
            {loading ? (
              <View style={styles.commentLoadingState}>
                <ActivityIndicator color={colors.primary} />
                <Text
                  style={[
                    styles.commentStateText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Loading comments…
                </Text>
              </View>
            ) : tree.length ? (
              tree.map((node) => (
                <CommentNodeView
                  key={node.id}
                  node={node}
                  depth={0}
                  colors={colors}
                  currentUserId={currentUserId}
                  onReply={onReply}
                  onLike={onLike}
                  onOptions={onOptions}
                />
              ))
            ) : (
              <View style={styles.commentEmptyState}>
                <View
                  style={[
                    styles.commentEmptyIcon,
                    { backgroundColor: colors.background },
                  ]}
                >
                  <Ionicons
                    name="chatbubble-ellipses-outline"
                    size={25}
                    color={colors.textSecondary}
                  />
                </View>
                <Text
                  style={[
                    styles.commentEmptyTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  No comments yet
                </Text>
                <Text
                  style={[
                    styles.commentStateText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Start the conversation.
                </Text>
              </View>
            )}
          </ScrollView>
          {editingCommentId ? (
            <View
              style={[
                styles.replyingBar,
                {
                  backgroundColor: colors.background,
                  borderTopColor: colors.divider,
                },
              ]}
            >
              <View style={styles.replyingBarTextWrap}>
                <Ionicons
                  name="create-outline"
                  size={15}
                  color={colors.primary}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.replyingBarText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Editing your comment
                </Text>
              </View>
              <Pressable onPress={onCancelReply} hitSlop={8}>
                <Ionicons
                  name="close-circle-outline"
                  size={20}
                  color={colors.textSecondary}
                />
              </Pressable>
            </View>
          ) : replyTarget ? (
            <View
              style={[
                styles.replyingBar,
                {
                  backgroundColor: colors.background,
                  borderTopColor: colors.divider,
                },
              ]}
            >
              <View style={styles.replyingBarTextWrap}>
                <Ionicons
                  name="return-down-forward-outline"
                  size={15}
                  color={colors.primary}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.replyingBarText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Replying to {replyTarget.authorName}
                </Text>
              </View>
              <Pressable onPress={onCancelReply} hitSlop={8}>
                <Ionicons
                  name="close-circle-outline"
                  size={20}
                  color={colors.textSecondary}
                />
              </Pressable>
            </View>
          ) : null}
          <View
            style={[
              styles.commentComposer,
              {
                backgroundColor: colors.surface,
                borderTopColor: colors.divider,
              },
            ]}
          >
            <TextInput
              ref={inputRef}
              value={commentText}
              onChangeText={onChangeText}
              placeholder={
                editingCommentId
                  ? "Edit your comment…"
                  : replyTarget
                    ? "Write a reply…"
                    : "Write a comment…"
              }
              placeholderTextColor={colors.textSecondary}
              multiline
              blurOnSubmit={false}
              returnKeyType="default"
              textAlignVertical="top"
              maxLength={1000}
              style={[
                styles.commentInput,
                {
                  color: colors.textPrimary,
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                },
              ]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                editingCommentId
                  ? "Save comment edit"
                  : replyTarget
                    ? "Send reply"
                    : "Send comment"
              }
              disabled={!canSubmit}
              onPress={onSubmit}
              style={[
                styles.commentSend,
                {
                  backgroundColor: canSubmit
                    ? colors.primary
                    : colors.disabledBackground,
                },
              ]}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Ionicons
                  name={editingCommentId ? "checkmark" : "send"}
                  size={17}
                  color={canSubmit ? "#FFFFFF" : colors.textSecondary}
                />
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export default function ForYouScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();
  const { session } = useAuth();
  const insets = useSafeAreaInsets();
  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;
  const currentUserId = session?.userId ?? null;
  const horizontalPadding = Math.max(16, Math.min(22, width * 0.055));
  const liveColor = colorScheme === "dark" ? "#EF4444" : "#DC2626";

  const [activeFeed, setActiveFeed] = useState<FeedTab>("forYou");
  const [posts, setPosts] = useState<Post[]>([]);
  const [liveRooms, setLiveRooms] = useState<Room[]>([]);
  const [currentAvatarUrl, setCurrentAvatarUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [commentModalPostId, setCommentModalPostId] = useState<string | null>(
    null,
  );
  const [commentText, setCommentText] = useState("");
  const [commentLoading, setCommentLoading] = useState(false);
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [replyTarget, setReplyTarget] = useState<CommentItem | null>(null);
  const [shareModalPostId, setShareModalPostId] = useState<string | null>(null);
  const [shareMode, setShareMode] = useState<ShareDestinationMode>("menu");
  const [shareRooms, setShareRooms] = useState<Room[]>([]);
  const [shareRoomsLoading, setShareRoomsLoading] = useState(false);
  const [directShareTargets, setDirectShareTargets] = useState<
    DirectShareTarget[]
  >([]);
  const [directShareLoading, setDirectShareLoading] = useState(false);
  const [shareSubmitting, setShareSubmitting] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [actionSheet, setActionSheet] = useState<ForYouActionSheetState>(null);
  const [commentKeyboardVisible, setCommentKeyboardVisible] = useState(false);
  const commentInputRef = useRef<TextInput | null>(null);

  const commentPost = useMemo(
    () => posts.find((post) => post.id === commentModalPostId) ?? null,
    [commentModalPostId, posts],
  );

  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSubscription = Keyboard.addListener(showEvent, () =>
      setCommentKeyboardVisible(true),
    );
    const hideSubscription = Keyboard.addListener(hideEvent, () =>
      setCommentKeyboardVisible(false),
    );
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);

  const focusCommentComposer = useCallback(() => {
    requestAnimationFrame(() => commentInputRef.current?.focus());
  }, []);

  const updatePost = useCallback(
    (postId: string, updater: (post: Post) => Post) => {
      setPosts((current) =>
        current.map((post) => (post.id === postId ? updater(post) : post)),
      );
    },
    [],
  );

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return undefined;
      let lastBackAt = 0;
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          const now = Date.now();
          if (now - lastBackAt < 2000) {
            BackHandler.exitApp();
            return true;
          }
          lastBackAt = now;
          ToastAndroid.show("Press back again to exit 1Go", ToastAndroid.SHORT);
          return true;
        },
      );
      return () => subscription.remove();
    }, []),
  );

  const loadLiveRooms = useCallback(async () => {
    try {
      const { data, error } = await supabase.rpc("get_discover_rooms", {
        p_limit: 8,
      });
      if (error) throw error;
      const roomRows = (data ?? []) as RawRoom[];
      const resolved = await Promise.all(
        roomRows.map(async (row) => {
          const imageUrl = await resolvePrivateUrl(
            ROOM_BUCKET,
            safeString(row.image_url) || null,
          );
          return roomFromRow(row, imageUrl);
        }),
      );
      setLiveRooms(resolved.filter((room): room is Room => Boolean(room)));
    } catch (error) {
      console.error("[1Go For You] Live rooms load failed:", error);
      setLiveRooms([]);
    }
  }, []);

  const loadFeed = useCallback(async () => {
    if (!currentUserId) {
      setPosts([]);
      setCurrentAvatarUrl(null);
      setLoading(false);
      return;
    }
    try {
      setErrorText(null);
      const [
        profileResult,
        followResult,
        interestResult,
        blockResult,
        hiddenResult,
      ] = await Promise.all([
        supabase
          .from("profiles")
          .select("display_name, username, profile_photo_url, status")
          .eq("id", currentUserId)
          .maybeSingle(),
        supabase
          .from("user_follows")
          .select("follower_id, followed_user_id, followed_organization_id")
          .eq("follower_id", currentUserId),
        supabase
          .from("user_interests")
          .select("interest_id")
          .eq("user_id", currentUserId),
        supabase
          .from("user_blocks")
          .select("blocker_id, blocked_id")
          .or(`blocker_id.eq.${currentUserId},blocked_id.eq.${currentUserId}`),
        supabase
          .from("post_hides")
          .select("post_id")
          .eq("user_id", currentUserId),
      ]);
      if (profileResult.error) throw profileResult.error;
      if (followResult.error) throw followResult.error;
      if (interestResult.error) throw interestResult.error;
      if (blockResult.error) throw blockResult.error;
      if (hiddenResult.error) throw hiddenResult.error;
      const hiddenPostIds = new Set(
        (hiddenResult.data ?? []).map((row: any) => String(row.post_id)),
      );
      const avatar = await resolvePrivateUrl(
        PROFILE_BUCKET,
        safeString(profileResult.data?.profile_photo_url) || null,
      );
      setCurrentAvatarUrl(avatar);
      const followedUserIds = new Set(
        (followResult.data ?? [])
          .map((row: any) => row.followed_user_id)
          .filter(Boolean)
          .map(String),
      );
      const followedOrganizationIds = new Set(
        (followResult.data ?? [])
          .map((row: any) => row.followed_organization_id)
          .filter(Boolean)
          .map(String),
      );
      const interestIds = new Set(
        (interestResult.data ?? [])
          .map((row: any) => row.interest_id)
          .filter(Boolean)
          .map(String),
      );
      const blockedUserIds = new Set<string>();
      (blockResult.data ?? []).forEach((row: any) => {
        const blocker = safeString(row.blocker_id);
        const blocked = safeString(row.blocked_id);
        if (blocker === currentUserId && blocked) blockedUserIds.add(blocked);
        if (blocked === currentUserId && blocker) blockedUserIds.add(blocker);
      });
      let rawPostRows: RawPost[] = [];
      if (activeFeed === "following") {
        const [followedUsersResult, followedOrganizationsResult] =
          await Promise.all([
            followedUserIds.size
              ? supabase
                  .from("posts")
                  .select(
                    "id, author_user_id, author_organization_id, room_id, topic_id, body, visibility, created_at, updated_at",
                  )
                  .eq("visibility", "public")
                  .in("author_user_id", [...followedUserIds])
                  .order("created_at", { ascending: false })
                  .limit(MAX_FEED_POSTS)
              : Promise.resolve({ data: [], error: null }),
            followedOrganizationIds.size
              ? supabase
                  .from("posts")
                  .select(
                    "id, author_user_id, author_organization_id, room_id, topic_id, body, visibility, created_at, updated_at",
                  )
                  .eq("visibility", "public")
                  .in("author_organization_id", [...followedOrganizationIds])
                  .order("created_at", { ascending: false })
                  .limit(MAX_FEED_POSTS)
              : Promise.resolve({ data: [], error: null }),
          ]);
        if (followedUsersResult.error) throw followedUsersResult.error;
        if (followedOrganizationsResult.error)
          throw followedOrganizationsResult.error;
        const merged = new Map<string, RawPost>();
        [
          ...(followedUsersResult.data ?? []),
          ...(followedOrganizationsResult.data ?? []),
        ].forEach((row) => merged.set(String(row.id), row as RawPost));
        rawPostRows = [...merged.values()];
      } else {
        const { data, error } = await supabase
          .from("posts")
          .select(
            "id, author_user_id, author_organization_id, room_id, topic_id, body, visibility, created_at, updated_at",
          )
          .eq("visibility", "public")
          .order("created_at", { ascending: false })
          .limit(MAX_FEED_POSTS);
        if (error) throw error;
        rawPostRows = (data ?? []) as RawPost[];
      }
      rawPostRows = rawPostRows.filter((row) => {
        const authorUserId = safeString(row.author_user_id);
        if (authorUserId && blockedUserIds.has(authorUserId)) return false;
        if (hiddenPostIds.has(String(row.id))) return false;
        return Boolean(row.id);
      });
      if (!rawPostRows.length) {
        setPosts([]);
        return;
      }
      const postIds = rawPostRows.map((row) => String(row.id));
      const authorUserIds = [
        ...new Set(
          rawPostRows
            .map((row) => safeString(row.author_user_id))
            .filter(Boolean),
        ),
      ];
      const authorOrganizationIds = [
        ...new Set(
          rawPostRows
            .map((row) => safeString(row.author_organization_id))
            .filter(Boolean),
        ),
      ];
      const roomIds = [
        ...new Set(
          rawPostRows.map((row) => safeString(row.room_id)).filter(Boolean),
        ),
      ];
      const topicIds = [
        ...new Set(
          rawPostRows.map((row) => safeString(row.topic_id)).filter(Boolean),
        ),
      ];
      const [
        profilesResult,
        organizationsResult,
        roomsResult,
        roomMembershipsResult,
        mediaResult,
        reactionsResult,
        commentsResult,
        sharesResult,
        interestsResult,
      ] = await Promise.all([
        authorUserIds.length
          ? supabase
              .from("profiles")
              .select("id, display_name, username, profile_photo_url, status")
              .in("id", authorUserIds)
          : Promise.resolve({ data: [], error: null }),
        authorOrganizationIds.length
          ? supabase
              .from("organizations")
              .select("id, name, username, logo_url, is_verified, status")
              .in("id", authorOrganizationIds)
          : Promise.resolve({ data: [], error: null }),
        roomIds.length
          ? supabase
              .from("rooms")
              .select(
                "id, name, description, image_url, status, visibility, start_time, expires_at, current_participants",
              )
              .in("id", roomIds)
          : Promise.resolve({ data: [], error: null }),
        roomIds.length
          ? supabase
              .from("room_members")
              .select("room_id")
              .eq("user_id", currentUserId)
              .eq("status", "active")
              .in("room_id", roomIds)
          : Promise.resolve({ data: [], error: null }),
        supabase
          .from("post_media")
          .select("post_id, media_url, media_type, sort_order")
          .in("post_id", postIds)
          .order("sort_order", { ascending: true }),
        supabase
          .from("post_reactions")
          .select("post_id, user_id, reaction_type")
          .in("post_id", postIds),
        supabase.from("comments").select("post_id").in("post_id", postIds),
        supabase.from("post_shares").select("post_id").in("post_id", postIds),
        topicIds.length
          ? supabase.from("interests").select("id, name").in("id", topicIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (profilesResult.error) throw profilesResult.error;
      if (organizationsResult.error) throw organizationsResult.error;
      if (roomsResult.error) throw roomsResult.error;
      if (roomMembershipsResult.error) throw roomMembershipsResult.error;
      if (mediaResult.error) throw mediaResult.error;
      if (reactionsResult.error) throw reactionsResult.error;
      if (commentsResult.error) throw commentsResult.error;
      if (sharesResult.error) throw sharesResult.error;
      if (interestsResult.error) throw interestsResult.error;
      const profileMap = new Map<string, ProfileRow>(
        ((profilesResult.data ?? []) as ProfileRow[]).map((row) => [
          String(row.id),
          row,
        ]),
      );
      const organizationMap = new Map<string, OrganizationRow>(
        ((organizationsResult.data ?? []) as OrganizationRow[]).map((row) => [
          String(row.id),
          row,
        ]),
      );
      const topicNameMap = new Map<string, string>(
        ((interestsResult.data ?? []) as any[]).map((row) => [
          String(row.id),
          safeString(row.name),
        ]),
      );
      const roomMap = new Map<string, RawRoom>(
        ((roomsResult.data ?? []) as RawRoom[]).map((row) => [
          String(row.id),
          row,
        ]),
      );
      const joinedRoomIds = new Set<string>(
        ((roomMembershipsResult.data ?? []) as any[]).map((row) =>
          String(row.room_id),
        ),
      );
      const mediaMap = new Map<string, RawPost>();
      ((mediaResult.data ?? []) as any[]).forEach((media) => {
        const postId = String(media.post_id);
        if (!mediaMap.has(postId)) mediaMap.set(postId, media);
      });
      const likeCountMap = new Map<string, number>();
      const likedByMe = new Set<string>();
      ((reactionsResult.data ?? []) as any[]).forEach((reaction) => {
        if (String(reaction.reaction_type || "like") !== "like") return;
        const postId = String(reaction.post_id);
        likeCountMap.set(postId, (likeCountMap.get(postId) ?? 0) + 1);
        if (String(reaction.user_id) === currentUserId) likedByMe.add(postId);
      });
      const commentCountMap = new Map<string, number>();
      ((commentsResult.data ?? []) as any[]).forEach((comment) => {
        const postId = String(comment.post_id);
        commentCountMap.set(postId, (commentCountMap.get(postId) ?? 0) + 1);
      });
      const shareCountMap = new Map<string, number>();
      ((sharesResult.data ?? []) as any[]).forEach((share) => {
        const postId = String(share.post_id);
        shareCountMap.set(postId, (shareCountMap.get(postId) ?? 0) + 1);
      });
      const prepared = await Promise.all(
        rawPostRows.map(async (row) => {
          const id = String(row.id);
          const authorUserId = safeString(row.author_user_id);
          const authorOrganizationId = safeString(row.author_organization_id);
          const authorProfile = authorUserId
            ? profileMap.get(authorUserId)
            : null;
          const authorOrganization = authorOrganizationId
            ? organizationMap.get(authorOrganizationId)
            : null;
          if (!authorProfile && !authorOrganization) return null;
          const authorType: Post["authorType"] = authorOrganizationId
            ? "organization"
            : "person";
          const authorId = authorOrganizationId || authorUserId;
          const avatarUrl = await resolvePrivateUrl(
            PROFILE_BUCKET,
            authorType === "organization"
              ? safeString(authorOrganization?.logo_url) || null
              : safeString(authorProfile?.profile_photo_url) || null,
          );
          const media = mediaMap.get(id);
          const mediaUrl = await resolvePrivateUrl(
            PROFILE_BUCKET,
            safeString(media?.media_url) || null,
          );
          const rawRoom = roomMap.get(safeString(row.room_id));
          const roomImageUrl = await resolvePrivateUrl(
            ROOM_BUCKET,
            safeString(rawRoom?.image_url) || null,
          );
          const room = roomFromRow(rawRoom, roomImageUrl);
          if (room) {
            room.isMember = joinedRoomIds.has(room.id);
            const startsAt = parseDate(rawRoom?.start_time);
            const expiresAt = parseDate(rawRoom?.expires_at);
            const now = Date.now();
            if (startsAt && startsAt > now) room.status = "upcoming";
            else if (expiresAt && expiresAt <= now) room.status = "active";
            else room.status = safeString(rawRoom?.status, "active");
          }
          const createdAt =
            safeString(row.created_at) || new Date().toISOString();
          const likes = likeCountMap.get(id) ?? 0;
          const commentCount = commentCountMap.get(id) ?? 0;
          const shares = shareCountMap.get(id) ?? 0;
          const topicId = safeString(row.topic_id);
          const ageHours = Math.max(
            0,
            (Date.now() - parseDate(createdAt)) / 3_600_000,
          );
          const recencyScore = Math.max(0, 18 - Math.min(18, ageHours));
          const engagementScore =
            likes * 0.35 + commentCount * 1.25 + shares * 0.9;
          const followScore =
            authorUserId && followedUserIds.has(authorUserId)
              ? 30
              : authorOrganizationId &&
                  followedOrganizationIds.has(authorOrganizationId)
                ? 28
                : 0;
          const interestScore = topicId && interestIds.has(topicId) ? 12 : 0;
          const liveRoomScore = room?.status === "active" ? 16 : 0;
          const authorPenalty =
            activeFeed === "forYou" && authorUserId === currentUserId ? 1 : 0;
          const score =
            recencyScore +
            engagementScore +
            followScore +
            interestScore +
            liveRoomScore -
            authorPenalty;
          const displayName =
            authorType === "organization"
              ? safeString(authorOrganization?.name, "Organization")
              : getProfileName(authorProfile);
          const username =
            authorType === "organization"
              ? getUsername(authorOrganization?.username)
              : getUsername(authorProfile?.username);
          return {
            id,
            authorType,
            authorId,
            name: displayName,
            username,
            avatarUrl,
            verified:
              authorType === "organization"
                ? Boolean(authorOrganization?.is_verified)
                : false,
            time: formatRelativeTime(createdAt),
            createdAt,
            text: safeString(row.body),
            mediaUrl,
            mediaPath: safeString(media?.media_url) || null,
            mediaType: safeString(media?.media_type) || null,
            likes,
            comments: commentCount,
            shares,
            likedByMe: likedByMe.has(id),
            room,
            roomId: safeString(row.room_id) || null,
            topicId: topicId || null,
            score,
            topicName: topicNameMap.get(topicId) || null,
          } as Post & { topicName: string | null };
        }),
      );
      const finalPosts = prepared
        .filter((post): post is Post & { topicName: string | null } =>
          Boolean(post),
        )
        .sort((a, b) =>
          activeFeed === "following"
            ? parseDate(b.createdAt) - parseDate(a.createdAt)
            : b.score - a.score,
        )
        .slice(0, MAX_FEED_POSTS)
        .map((post) => {
          const { topicName: _topicName, ...cleanPost } = post;
          return cleanPost;
        });
      setPosts(finalPosts);
      forYouCache.set(`${currentUserId}:${activeFeed}`, {
        posts: finalPosts,
        avatarUrl: avatar,
        liveRooms,
        cachedAt: Date.now(),
      });
    } catch (error) {
      console.error("[1Go For You] Feed load failed:", error);
      setErrorText(
        error instanceof Error
          ? error.message
          : "We couldn't load your feed right now.",
      );
      setPosts([]);
    }
  }, [activeFeed, currentUserId]);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadFeed(), loadLiveRooms()]);
    setRefreshing(false);
  }, [loadFeed, loadLiveRooms]);

  useEffect(() => {
    let cancelled = false;
    const cacheKey = `${currentUserId}:${activeFeed}`;
    const cached = currentUserId ? forYouCache.get(cacheKey) : undefined;
    const run = async () => {
      if (cached && Date.now() - cached.cachedAt < 30000) {
        setPosts(cached.posts);
        setCurrentAvatarUrl(cached.avatarUrl);
        setLiveRooms(cached.liveRooms);
        setLoading(false);
        await Promise.all([loadFeed(), loadLiveRooms()]);
        return;
      }
      setLoading(true);
      await Promise.all([loadFeed(), loadLiveRooms()]);
      if (!cancelled) setLoading(false);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [loadFeed, loadLiveRooms]);

  const togglePostLike = useCallback(
    async (post: Post) => {
      if (!currentUserId) return;
      try {
        if (post.likedByMe) {
          const { error } = await supabase
            .from("post_reactions")
            .delete()
            .eq("post_id", post.id)
            .eq("user_id", currentUserId)
            .eq("reaction_type", "like");
          if (error) throw error;
          updatePost(post.id, (current) => ({
            ...current,
            likedByMe: false,
            likes: Math.max(0, current.likes - 1),
          }));
          return;
        }
        const { data: existing, error: existingError } = await supabase
          .from("post_reactions")
          .select("post_id, user_id, reaction_type")
          .eq("post_id", post.id)
          .eq("user_id", currentUserId)
          .eq("reaction_type", "like")
          .limit(1);
        if (existingError) throw existingError;
        if (!existing?.length) {
          // Post-like notifications are created by the Supabase database trigger on post_reactions.
          const { error } = await supabase.from("post_reactions").insert({
            post_id: post.id,
            user_id: currentUserId,
            reaction_type: "like",
          });
          if (error) throw error;
          updatePost(post.id, (current) => ({
            ...current,
            likedByMe: true,
            likes: current.likes + 1,
          }));
        }
      } catch (error) {
        console.error("[1Go For You] Like toggle failed:", error);
        Alert.alert(
          "Could not update like",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, updatePost],
  );

  const loadComments = useCallback(
    async (postId: string) => {
      if (!currentUserId) return;
      setCommentLoading(true);
      try {
        const { data: commentRows, error: commentsError } = await supabase
          .from("comments")
          .select(
            "id, post_id, author_id, body, parent_comment_id, created_at, updated_at",
          )
          .eq("post_id", postId)
          .order("created_at", { ascending: true });
        if (commentsError) throw commentsError;
        const commentIds = [
          ...new Set(
            (commentRows ?? [])
              .map((row: any) => String(row.id))
              .filter(Boolean),
          ),
        ];
        const { data: reactionRows, error: reactionError } = commentIds.length
          ? await supabase
              .from("comment_reactions")
              .select("comment_id, user_id, reaction_type")
              .in("comment_id", commentIds)
          : { data: [], error: null };
        if (reactionError)
          console.warn(
            "[1Go] Comment reactions unavailable; comments will still load:",
            reactionError.message,
          );
        const safeReactionRows = reactionError ? [] : (reactionRows ?? []);
        const commentLikeCounts = new Map<string, number>();
        const commentLikedByMe = new Set<string>();
        (safeReactionRows as any[]).forEach((reaction) => {
          if (String(reaction.reaction_type || "like") !== "like") return;
          const id = String(reaction.comment_id);
          commentLikeCounts.set(id, (commentLikeCounts.get(id) ?? 0) + 1);
          if (String(reaction.user_id) === currentUserId)
            commentLikedByMe.add(id);
        });
        const authorIds = [
          ...new Set(
            (commentRows ?? [])
              .map((row: any) => safeString(row.author_id))
              .filter(Boolean),
          ),
        ];
        let authors: ProfileRow[] = [];
        if (authorIds.length) {
          const { data, error } = await supabase
            .from("profiles")
            .select("id, display_name, username, profile_photo_url, status")
            .in("id", authorIds);
          if (error) throw error;
          authors = (data ?? []) as ProfileRow[];
        }
        const authorMap = new Map<string, ProfileRow>(
          authors.map((author) => [String(author.id), author]),
        );
        const prepared = await Promise.all(
          (commentRows ?? []).map(async (row: any) => {
            const author = authorMap.get(String(row.author_id));
            const avatarUrl = await resolvePrivateUrl(
              PROFILE_BUCKET,
              safeString(author?.profile_photo_url) || null,
            );
            return {
              id: String(row.id),
              postId: String(row.post_id),
              authorId: String(row.author_id),
              authorName: getProfileName(author),
              authorUsername: getUsername(author?.username),
              avatarUrl,
              body: safeString(row.body),
              createdAt: safeString(row.created_at),
              parentCommentId: safeString(row.parent_comment_id) || null,
              likes: commentLikeCounts.get(String(row.id)) ?? 0,
              likedByMe: commentLikedByMe.has(String(row.id)),
            } satisfies CommentItem;
          }),
        );
        setComments(prepared);
        updatePost(postId, (current) => ({
          ...current,
          comments: prepared.length,
        }));
      } catch (error) {
        console.error("[1Go For You] Comments load failed:", error);
        Alert.alert(
          "Could not load comments",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setCommentLoading(false);
      }
    },
    [currentUserId, updatePost],
  );

  const openComments = useCallback(
    (post: Post) => {
      setCommentModalPostId(post.id);
      setComments([]);
      setCommentText("");
      setReplyTarget(null);
      setEditingCommentId(null);
      void loadComments(post.id);
    },
    [loadComments],
  );

  const submitComment = useCallback(async () => {
    if (!currentUserId || !commentModalPostId || commentSubmitting) return;
    const body = commentText.trim();
    if (!body) return;
    setCommentSubmitting(true);
    try {
      if (editingCommentId) {
        const { error } = await supabase
          .from("comments")
          .update({ body })
          .eq("id", editingCommentId)
          .eq("author_id", currentUserId);
        if (error) throw error;
        setEditingCommentId(null);
        setCommentText("");
        await loadComments(commentModalPostId);
        return;
      }
      const insertPayload: Record<string, string> = {
        post_id: commentModalPostId,
        author_id: currentUserId,
        body,
      };
      if (replyTarget?.id) insertPayload.parent_comment_id = replyTarget.id;
      // Comment/reply notifications are created by the Supabase database trigger on comments.
      const { error } = await supabase.from("comments").insert(insertPayload);
      if (error) throw error;
      setCommentText("");
      setReplyTarget(null);
      await loadComments(commentModalPostId);
    } catch (error) {
      Alert.alert(
        "Could not save comment",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setCommentSubmitting(false);
    }
  }, [
    commentModalPostId,
    commentSubmitting,
    commentText,
    currentUserId,
    editingCommentId,
    loadComments,
    replyTarget,
  ]);

  const toggleCommentLike = useCallback(
    async (comment: CommentItem) => {
      if (!currentUserId) return;
      try {
        if (comment.likedByMe) {
          const { error } = await supabase
            .from("comment_reactions")
            .delete()
            .eq("comment_id", comment.id)
            .eq("user_id", currentUserId);
          if (error) throw error;
          setComments((items) =>
            items.map((item) =>
              item.id === comment.id
                ? {
                    ...item,
                    likedByMe: false,
                    likes: Math.max(0, item.likes - 1),
                  }
                : item,
            ),
          );
        } else {
          // Comment-like notifications are created by the database trigger when comment_reactions support is installed.
          const { error } = await supabase.from("comment_reactions").insert({
            comment_id: comment.id,
            user_id: currentUserId,
            reaction_type: "like",
          });
          if (error) throw error;
          setComments((items) =>
            items.map((item) =>
              item.id === comment.id
                ? { ...item, likedByMe: true, likes: item.likes + 1 }
                : item,
            ),
          );
        }
      } catch (error) {
        Alert.alert(
          "Could not update comment like",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId],
  );

  const editComment = useCallback(
    (comment: CommentItem) => {
      if (comment.authorId !== currentUserId) return;
      setEditingCommentId(comment.id);
      setReplyTarget(null);
      setCommentText(comment.body);
      focusCommentComposer();
    },
    [currentUserId, focusCommentComposer],
  );

  const performDeleteComment = useCallback(
    async (comment: CommentItem) => {
      if (!currentUserId || comment.authorId !== currentUserId) return;
      try {
        const { error } = await supabase
          .from("comments")
          .delete()
          .eq("id", comment.id)
          .eq("author_id", currentUserId);
        if (error) throw error;
        if (commentModalPostId) await loadComments(commentModalPostId);
      } catch (error) {
        Alert.alert(
          "Could not delete comment",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [commentModalPostId, currentUserId, loadComments],
  );

  const reportComment = useCallback(
    (comment: CommentItem) => {
      if (!currentUserId) return;
      setActionSheet({ kind: "report-comment", comment });
    },
    [currentUserId],
  );

  const commentOptions = useCallback((comment: CommentItem) => {
    setActionSheet({ kind: "comment-options", comment });
  }, []);

  const closeShareModal = useCallback(() => {
    setShareModalPostId(null);
    setShareMode("menu");
    setShareRooms([]);
    setShareRoomsLoading(false);
    setDirectShareTargets([]);
    setDirectShareLoading(false);
    setShareSubmitting(false);
  }, []);

  const openShareModal = useCallback((post: Post) => {
    setShareModalPostId(post.id);
    setShareMode("menu");
    setShareRooms([]);
    setShareRoomsLoading(false);
    setDirectShareTargets([]);
    setDirectShareLoading(false);
    setShareSubmitting(false);
  }, []);

  const getShareLink = useCallback(
    (post: Post) =>
      ExpoLinking.createURL(`profile?post=${encodeURIComponent(post.id)}`),
    [],
  );

  const recordPostShare = useCallback(
    async (postId: string) => {
      if (!currentUserId) return;
      const { error } = await supabase.from("post_shares").insert({
        post_id: postId,
        user_id: currentUserId,
      });
      if (error) throw error;
      updatePost(postId, (current) => ({
        ...current,
        shares: current.shares + 1,
      }));
    },
    [currentUserId, updatePost],
  );

  const extensionForMedia = useCallback((post: Post) => {
    const source = post.mediaPath || "";
    const name = source.split("?")[0].split("/").pop() || "";
    const extension = name.includes(".")
      ? name.split(".").pop()?.toLowerCase() || ""
      : "";
    if (extension) return extension;
    if (post.mediaType?.toLowerCase().includes("video")) return "mp4";
    if (post.mediaType?.toLowerCase().includes("png")) return "png";
    return "jpg";
  }, []);

  const copyPostMedia = useCallback(
    async (post: Post, destinationBucket: string, destinationPath: string) => {
      if (!post.mediaPath) return null;

      let arrayBuffer: ArrayBuffer;
      const sourceUrl =
        post.mediaUrl && /^https?:\/\//i.test(post.mediaUrl)
          ? post.mediaUrl
          : /^https?:\/\//i.test(post.mediaPath)
            ? post.mediaPath
            : null;

      if (sourceUrl) {
        const response = await fetch(sourceUrl);
        if (!response.ok) {
          throw new Error("The post media could not be downloaded.");
        }
        arrayBuffer = await response.arrayBuffer();
      } else {
        const { data, error } = await supabase.storage
          .from(PROFILE_BUCKET)
          .download(normalizeStoragePath(PROFILE_BUCKET, post.mediaPath));
        if (error || !data) {
          throw error || new Error("The post media could not be read.");
        }
        arrayBuffer = await data.arrayBuffer();
      }

      const { error: uploadError } = await supabase.storage
        .from(destinationBucket)
        .upload(destinationPath, arrayBuffer, {
          contentType:
            post.mediaType ||
            (post.mediaType?.toLowerCase().includes("video")
              ? "video/mp4"
              : "image/jpeg"),
          cacheControl: "3600",
          upsert: false,
        });

      if (uploadError) throw uploadError;
      return destinationPath;
    },
    [],
  );

  const loadShareRooms = useCallback(async () => {
    if (!currentUserId) {
      setShareRooms([]);
      setShareRoomsLoading(false);
      return;
    }

    setShareRoomsLoading(true);
    try {
      const { data: members, error: memberError } = await supabase
        .from("room_members")
        .select("room_id")
        .eq("user_id", currentUserId)
        .eq("status", "active");
      if (memberError) throw memberError;

      const ids = [
        ...new Set(
          (members ?? [])
            .map((row: any) => String(row.room_id))
            .filter(Boolean),
        ),
      ];

      if (!ids.length) {
        setShareRooms([]);
        return;
      }

      const { data: roomRows, error } = await supabase
        .from("rooms")
        .select(
          "id,name,description,image_url,status,visibility,current_participants",
        )
        .in("id", ids);
      if (error) throw error;

      const resolvedRooms = await Promise.all(
        (roomRows ?? []).map(async (row: any) =>
          roomFromRow(
            row,
            await resolvePrivateUrl(
              ROOM_BUCKET,
              safeString(row.image_url) || null,
            ),
          ),
        ),
      );
      setShareRooms(
        resolvedRooms.filter((room): room is Room => Boolean(room)),
      );
    } catch (error) {
      console.error("[1Go For You] Share rooms failed:", error);
      setShareRooms([]);
      Alert.alert(
        "Unable to load rooms",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setShareRoomsLoading(false);
    }
  }, [currentUserId]);

  const loadDirectShareTargets = useCallback(async () => {
    if (!currentUserId || directShareLoading) return;
    setDirectShareLoading(true);

    try {
      const { data: memberRows, error: memberError } = await supabase
        .from("private_chat_members")
        .select("chat_id,user_id")
        .eq("user_id", currentUserId);
      if (memberError) throw memberError;

      const chatIds = [
        ...new Set(
          (memberRows ?? [])
            .map((row: any) => String(row.chat_id))
            .filter(Boolean),
        ),
      ];
      if (!chatIds.length) {
        setDirectShareTargets([]);
        return;
      }

      const [chatResult, membersResult] = await Promise.all([
        supabase
          .from("private_chats")
          .select("id,chat_type,created_at")
          .in("id", chatIds)
          .eq("chat_type", "direct"),
        supabase
          .from("private_chat_members")
          .select("chat_id,user_id")
          .in("chat_id", chatIds),
      ]);
      if (chatResult.error) throw chatResult.error;
      if (membersResult.error) throw membersResult.error;

      const directChatIds = new Set(
        (chatResult.data ?? []).map((chat: any) => String(chat.id)),
      );
      const otherUserIds = new Set<string>();
      (membersResult.data ?? []).forEach((row: any) => {
        const chatId = String(row.chat_id);
        const userId = String(row.user_id);
        if (directChatIds.has(chatId) && userId !== currentUserId) {
          otherUserIds.add(userId);
        }
      });

      if (!otherUserIds.size) {
        setDirectShareTargets([]);
        return;
      }

      const { data: profiles, error: profileError } = await supabase
        .from("profiles")
        .select("id,display_name,username,profile_photo_url")
        .in("id", [...otherUserIds]);
      if (profileError) throw profileError;

      const profileMap = new Map<string, any>(
        (profiles ?? []).map((profile: any) => [String(profile.id), profile]),
      );
      const candidates = (membersResult.data ?? [])
        .map((row: any) => ({
          chatId: String(row.chat_id),
          userId: String(row.user_id),
        }))
        .filter(
          (row) =>
            directChatIds.has(row.chatId) && row.userId !== currentUserId,
        );

      const resolvedTargets = await Promise.all(
        candidates.map(async ({ chatId, userId }) => {
          const profile = profileMap.get(userId);
          if (!profile) return null;
          return {
            chatId,
            userId,
            name:
              safeString(profile.display_name) ||
              safeString(profile.username) ||
              "1Go User",
            username: safeString(profile.username).replace(/^@+/, "") || null,
            avatarUrl: await resolvePrivateUrl(
              PROFILE_BUCKET,
              safeString(profile.profile_photo_url) || null,
            ),
          } satisfies DirectShareTarget;
        }),
      );

      const uniqueTargets = new Map<string, DirectShareTarget>();
      resolvedTargets.forEach((target) => {
        if (target && !uniqueTargets.has(target.userId)) {
          uniqueTargets.set(target.userId, target);
        }
      });
      setDirectShareTargets(
        [...uniqueTargets.values()].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      );
    } catch (error) {
      console.error("[1Go For You] Direct share targets failed:", error);
      setDirectShareTargets([]);
      Alert.alert(
        "Unable to load messages",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setDirectShareLoading(false);
    }
  }, [currentUserId, directShareLoading]);

  const shareAsPost = useCallback(
    async (post: Post) => {
      if (!currentUserId || shareSubmitting) return;
      setShareSubmitting(true);

      try {
        const { data: inserted, error } = await supabase
          .from("posts")
          .insert({
            author_user_id: currentUserId,
            room_id: post.roomId ?? post.room?.id ?? null,
            topic_id: post.topicId,
            body: post.text,
            visibility: "public",
          })
          .select("id")
          .single();
        if (error) throw error;
        if (!inserted?.id) throw new Error("The new post was not created.");

        if (post.mediaPath) {
          let sharedMediaPath: string | null = null;
          try {
            sharedMediaPath = await copyPostMedia(
              post,
              PROFILE_BUCKET,
              `posts/${currentUserId}/shared-${Date.now()}-${Math.random()
                .toString(36)
                .slice(2, 8)}.${extensionForMedia(post)}`,
            );
            const { error: mediaError } = await supabase
              .from("post_media")
              .insert({
                post_id: inserted.id,
                media_url: sharedMediaPath,
                media_type: post.mediaType || null,
                sort_order: 0,
              });
            if (mediaError) throw mediaError;
          } catch (mediaError) {
            await supabase.from("posts").delete().eq("id", inserted.id);
            if (sharedMediaPath) {
              await supabase.storage
                .from(PROFILE_BUCKET)
                .remove([sharedMediaPath]);
            }
            throw mediaError;
          }
        }

        await recordPostShare(post.id);
        closeShareModal();
        void loadFeed();
        Alert.alert("Post shared", "The post has been added to your feed.");
      } catch (error) {
        console.error("[1Go For You] Share as post failed:", error);
        Alert.alert(
          "Could not share as post",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setShareSubmitting(false);
      }
    },
    [
      closeShareModal,
      copyPostMedia,
      currentUserId,
      extensionForMedia,
      loadFeed,
      recordPostShare,
      shareSubmitting,
    ],
  );

  const shareToRoom = useCallback(
    async (post: Post, roomId: string) => {
      if (!currentUserId || shareSubmitting) return;
      setShareSubmitting(true);

      try {
        let mediaPath: string | null = null;
        const messageType = post.mediaPath
          ? post.mediaType?.toLowerCase().startsWith("video")
            ? "video"
            : "image"
          : "text";

        if (post.mediaPath) {
          mediaPath = await copyPostMedia(
            post,
            ROOM_BUCKET,
            `${roomId}/${currentUserId}/shared-${Date.now()}-${Math.random()
              .toString(36)
              .slice(2, 8)}.${extensionForMedia(post)}`,
          );
        }

        const { error } = await supabase.from("room_messages").insert({
          room_id: roomId,
          sender_id: currentUserId,
          message_type: messageType,
          message_body: post.text || null,
          media_url: mediaPath,
        });
        if (error) throw error;

        await recordPostShare(post.id);
        closeShareModal();
        Alert.alert("Shared to room", "The post was sent to the room.");
      } catch (error) {
        console.error("[1Go For You] Share to room failed:", error);
        Alert.alert(
          "Could not share to room",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setShareSubmitting(false);
      }
    },
    [
      closeShareModal,
      copyPostMedia,
      currentUserId,
      extensionForMedia,
      recordPostShare,
      shareSubmitting,
    ],
  );

  const shareToMessage = useCallback(
    async (post: Post, target: DirectShareTarget) => {
      if (!currentUserId || shareSubmitting) return;
      setShareSubmitting(true);

      try {
        let mediaPath: string | null = null;
        const messageType = post.mediaPath
          ? post.mediaType?.toLowerCase().startsWith("video")
            ? "video"
            : "image"
          : "text";

        if (post.mediaPath) {
          mediaPath = await copyPostMedia(
            post,
            "private-chat-media",
            `${target.chatId}/${currentUserId}/shared-${Date.now()}-${Math.random()
              .toString(36)
              .slice(2, 8)}.${extensionForMedia(post)}`,
          );
        }

        const { error } = await supabase.from("private_messages").insert({
          chat_id: target.chatId,
          sender_id: currentUserId,
          message_type: messageType,
          message_body: post.text || null,
          media_url: mediaPath,
        });
        if (error) throw error;

        await recordPostShare(post.id);
        closeShareModal();
        Alert.alert("Message sent", `Shared with ${target.name}.`);
      } catch (error) {
        console.error("[1Go For You] Share to message failed:", error);
        Alert.alert(
          "Could not share to message",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setShareSubmitting(false);
      }
    },
    [
      closeShareModal,
      copyPostMedia,
      currentUserId,
      extensionForMedia,
      recordPostShare,
      shareSubmitting,
    ],
  );

  const copyPostLink = useCallback(
    async (post: Post) => {
      try {
        await Clipboard.setStringAsync(getShareLink(post));
        await recordPostShare(post.id);
        closeShareModal();
        Alert.alert("Link copied", "The post link is ready to share.");
      } catch (error) {
        console.error("[1Go For You] Copy link failed:", error);
        Alert.alert(
          "Could not copy link",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [closeShareModal, getShareLink, recordPostShare],
  );

  const shareMore = useCallback(
    async (post: Post) => {
      try {
        const link = getShareLink(post);
        const message = [post.text?.trim(), link].filter(Boolean).join("\n\n");
        const result = await Share.share({ message });
        if (result.action !== Share.sharedAction) return;

        await recordPostShare(post.id);
        closeShareModal();
      } catch (error) {
        console.error("[1Go For You] More share failed:", error);
        Alert.alert(
          "Could not share post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [closeShareModal, getShareLink, recordPostShare],
  );

  const reportPost = useCallback(
    (post: Post) => {
      if (!currentUserId) return;
      setActionSheet({ kind: "report-post", post });
    },
    [currentUserId],
  );

  const submitReportReason = useCallback(
    async (reason: string) => {
      if (!currentUserId || !actionSheet) return;
      const target = actionSheet;
      setActionSheet(null);
      try {
        if (target.kind === "report-post") {
          const { error } = await supabase.from("reports").insert({
            reporter_id: currentUserId,
            reported_user_id:
              target.post.authorType === "person" ? target.post.authorId : null,
            post_id: target.post.id,
            reason,
          });
          if (error) throw error;
        } else if (target.kind === "report-comment") {
          const { error } = await supabase.from("reports").insert({
            reporter_id: currentUserId,
            reported_user_id: target.comment.authorId,
            comment_id: target.comment.id,
            reason,
          });
          if (error) throw error;
        }
      } catch (error) {
        Alert.alert(
          "Could not submit report",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [actionSheet, currentUserId],
  );

  const hidePost = useCallback(
    async (post: Post) => {
      if (!currentUserId) return;
      const { error } = await supabase
        .from("post_hides")
        .insert({ post_id: post.id, user_id: currentUserId });
      if (error) {
        Alert.alert("Could not hide post", error.message);
        return;
      }
      setPosts((items) => items.filter((item) => item.id !== post.id));
    },
    [currentUserId],
  );

  const performDeletePost = useCallback(
    async (post: Post) => {
      if (!currentUserId) return;
      try {
        const { error } = await supabase
          .from("posts")
          .delete()
          .eq("id", post.id)
          .eq("author_user_id", currentUserId);
        if (error) throw error;
        setPosts((items) => items.filter((item) => item.id !== post.id));
      } catch (error) {
        Alert.alert(
          "Could not delete post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId],
  );

  const postOptions = useCallback((post: Post) => {
    setActionSheet({ kind: "post-options", post });
  }, []);

  const closeComments = useCallback(() => {
    setCommentModalPostId(null);
    setCommentText("");
    setComments([]);
    setReplyTarget(null);
    setEditingCommentId(null);
    setCommentLoading(false);
    setCommentSubmitting(false);
    setCommentKeyboardVisible(false);
    Keyboard.dismiss();
  }, []);

  const actionSheetTitle =
    actionSheet?.kind === "delete-post-confirm"
      ? "Delete this post?"
      : actionSheet?.kind === "delete-comment-confirm"
        ? "Delete this comment?"
        : actionSheet?.kind === "post-options"
          ? "Post options"
          : actionSheet?.kind === "comment-options"
            ? "Comment options"
            : actionSheet?.kind === "report-post"
              ? "Report post"
              : actionSheet?.kind === "report-comment"
                ? "Report comment"
                : "";
  const actionSheetSubtitle =
    actionSheet?.kind === "delete-post-confirm"
      ? "This action cannot be undone."
      : actionSheet?.kind === "delete-comment-confirm"
        ? "Your comment and its replies will be removed."
        : actionSheet?.kind === "post-options"
          ? "Choose what you would like to do with this post."
          : actionSheet?.kind === "comment-options"
            ? actionSheet.comment.authorId === currentUserId
              ? "Manage your comment."
              : "Let us know if this comment breaks our rules."
            : actionSheet?.kind === "report-post"
              ? "Why are you reporting this post?"
              : actionSheet?.kind === "report-comment"
                ? "Choose the reason that best describes the issue."
                : "";

  const reportReasons = [
    {
      label: "Spam",
      description: "Repeated, misleading, or unwanted content.",
      icon: "mail-unread-outline" as const,
    },
    {
      label: "Harassment or bullying",
      description: "Targeted abuse or intimidation.",
      icon: "hand-left-outline" as const,
    },
    {
      label: "Hate speech",
      description: "Attacks against a person or group.",
      icon: "people-outline" as const,
    },
    {
      label: "Violence or threats",
      description: "Threats or promotion of harm.",
      icon: "warning-outline" as const,
    },
    {
      label: "Inappropriate content",
      description: "Content that violates community rules.",
      icon: "flag-outline" as const,
    },
    {
      label: "Other",
      description: "Another concern not listed above.",
      icon: "ellipsis-horizontal-circle-outline" as const,
    },
  ];

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
      edges={["top"]}
    >
      <View style={styles.container}>
        <View style={[styles.header, { paddingHorizontal: horizontalPadding }]}>
          <View style={styles.logo}>
            <Text style={[styles.logoOne, { color: colors.primary }]}>1</Text>
            <View style={styles.logoGoWrapper}>
              <Text style={[styles.logoGo, { color: colors.textPrimary }]}>
                Go
              </Text>
              <View
                style={[
                  styles.logoAccentLine,
                  { backgroundColor: colors.accent },
                ]}
              />
            </View>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Notifications"
              hitSlop={10}
              style={styles.headerIconButton}
            >
              <Ionicons
                name="notifications-outline"
                size={25}
                color={colors.textPrimary}
              />
            </Pressable>
            <View
              style={[
                styles.headerAvatar,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Image
                source={
                  currentAvatarUrl ? { uri: currentAvatarUrl } : FALLBACK_AVATAR
                }
                style={styles.headerAvatarImage}
                resizeMode="cover"
                fadeDuration={0}
              />
            </View>
          </View>
        </View>

        <View style={[styles.feedTabs, { borderBottomColor: colors.divider }]}>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: activeFeed === "forYou" }}
            onPress={() => setActiveFeed("forYou")}
            style={styles.feedTab}
          >
            <Text
              style={[
                styles.feedTabText,
                {
                  color:
                    activeFeed === "forYou"
                      ? colors.primary
                      : colors.textSecondary,
                },
              ]}
            >
              For You
            </Text>
            {activeFeed === "forYou" ? (
              <View
                style={[
                  styles.feedTabActive,
                  { backgroundColor: colors.primary },
                ]}
              />
            ) : null}
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: activeFeed === "following" }}
            onPress={() => setActiveFeed("following")}
            style={styles.feedTab}
          >
            <Text
              style={[
                styles.feedTabText,
                {
                  color:
                    activeFeed === "following"
                      ? colors.primary
                      : colors.textSecondary,
                },
              ]}
            >
              Following
            </Text>
            {activeFeed === "following" ? (
              <View
                style={[
                  styles.feedTabActive,
                  { backgroundColor: colors.primary },
                ]}
              />
            ) : null}
          </Pressable>
        </View>

        <ScrollView
          style={styles.feedScroll}
          contentContainerStyle={styles.feedContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void refreshAll()}
              tintColor={colors.primary}
            />
          }
        >
          {liveRooms.length ? (
            <View
              style={[
                styles.liveSection,
                { borderBottomColor: colors.divider },
              ]}
            >
              <View
                style={[
                  styles.liveHeading,
                  { paddingHorizontal: horizontalPadding },
                ]}
              >
                <View
                  style={[styles.liveIndicator, { backgroundColor: liveColor }]}
                />
                <Text
                  style={[
                    styles.liveHeadingText,
                    { color: colors.textPrimary },
                  ]}
                >
                  LIVE NOW
                </Text>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={[
                  styles.liveRoomsContent,
                  {
                    paddingLeft: horizontalPadding,
                    paddingRight: horizontalPadding,
                  },
                ]}
              >
                {liveRooms.map((room) => (
                  <LiveRoomCard key={room.id} room={room} colors={colors} />
                ))}
              </ScrollView>
            </View>
          ) : null}
          {loading ? (
            <View style={styles.loadingState}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text
                style={[styles.loadingText, { color: colors.textSecondary }]}
              >
                Loading your feed…
              </Text>
            </View>
          ) : errorText ? (
            <View style={styles.emptyState}>
              <View
                style={[
                  styles.emptyIcon,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name="cloud-offline-outline"
                  size={26}
                  color={colors.textSecondary}
                />
              </View>
              <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
                Feed unavailable
              </Text>
              <Text
                style={[
                  styles.emptyDescription,
                  { color: colors.textSecondary },
                ]}
              >
                {errorText}
              </Text>
              <Pressable
                onPress={() => void refreshAll()}
                style={[
                  styles.retryButton,
                  { backgroundColor: colors.primary },
                ]}
              >
                <Text style={styles.retryButtonText}>Try again</Text>
              </Pressable>
            </View>
          ) : posts.length ? (
            posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                colors={colors}
                horizontalPadding={horizontalPadding}
                onLike={() => void togglePostLike(post)}
                onComment={() => openComments(post)}
                onShare={() => openShareModal(post)}
                onOptions={() => postOptions(post)}
              />
            ))
          ) : (
            <View style={styles.emptyState}>
              <View
                style={[
                  styles.emptyIcon,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name="newspaper-outline"
                  size={27}
                  color={colors.textSecondary}
                />
              </View>
              <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
                {activeFeed === "following"
                  ? "No posts from people you follow"
                  : "Nothing to show yet"}
              </Text>
              <Text
                style={[
                  styles.emptyDescription,
                  { color: colors.textSecondary },
                ]}
              >
                {activeFeed === "following"
                  ? "Follow people or organizations to build your personal feed."
                  : "Posts will appear here as your 1Go community becomes active."}
              </Text>
            </View>
          )}
        </ScrollView>
      </View>

      <CommentSheet
        visible={Boolean(commentModalPostId)}
        post={commentPost}
        comments={comments}
        loading={commentLoading}
        submitting={commentSubmitting}
        commentText={commentText}
        replyTarget={replyTarget}
        editingCommentId={editingCommentId}
        currentUserId={currentUserId}
        colors={colors}
        commentKeyboardVisible={commentKeyboardVisible}
        bottomInset={insets.bottom}
        inputRef={commentInputRef}
        onClose={closeComments}
        onChangeText={setCommentText}
        onSubmit={() => void submitComment()}
        onReply={(comment) => {
          setEditingCommentId(null);
          setReplyTarget(comment);
          setCommentText("");
          focusCommentComposer();
        }}
        onCancelReply={() => {
          setReplyTarget(null);
          setEditingCommentId(null);
          setCommentText("");
        }}
        onLike={(comment) => void toggleCommentLike(comment)}
        onOptions={commentOptions}
      />

      <Modal
        visible={actionSheet !== null}
        animationType="slide"
        transparent
        statusBarTranslucent={Platform.OS === "android"}
        navigationBarTranslucent={Platform.OS === "android"}
        onRequestClose={() => setActionSheet(null)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setActionSheet(null)}
            accessibilityRole="button"
            accessibilityLabel="Close action menu"
          />
          <View
            style={[
              styles.profileActionSheet,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                paddingBottom: Math.max(insets.bottom, 16),
              },
            ]}
          >
            <View
              style={[
                styles.profileActionSheetHandle,
                { backgroundColor: colors.border },
              ]}
            />
            <View style={styles.profileActionSheetHeader}>
              <View style={styles.profileActionSheetHeadingWrap}>
                <Text
                  style={[
                    styles.profileActionSheetTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  {actionSheetTitle}
                </Text>
                <Text
                  style={[
                    styles.profileActionSheetSubtitle,
                    { color: colors.textSecondary },
                  ]}
                >
                  {actionSheetSubtitle}
                </Text>
              </View>
              <Pressable
                onPress={() => setActionSheet(null)}
                hitSlop={10}
                style={[
                  styles.profileActionSheetClose,
                  { backgroundColor: colors.background },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Close"
              >
                <Ionicons name="close" size={19} color={colors.textSecondary} />
              </Pressable>
            </View>

            {actionSheet?.kind === "post-options" ? (
              <View style={styles.profileActionSheetOptions}>
                {actionSheet.post.authorType === "person" &&
                actionSheet.post.authorId === currentUserId ? (
                  <>
                    <ProfileActionOption
                      icon="eye-off-outline"
                      title="Hide post"
                      description="Remove this post from your view."
                      colors={colors}
                      onPress={() => {
                        const post = actionSheet.post;
                        setActionSheet(null);
                        void hidePost(post);
                      }}
                    />
                    <ProfileActionOption
                      icon="trash-outline"
                      title="Delete post"
                      description="Permanently remove this post."
                      danger
                      colors={colors}
                      onPress={() =>
                        setActionSheet({
                          kind: "delete-post-confirm",
                          post: actionSheet.post,
                        })
                      }
                    />
                  </>
                ) : (
                  <>
                    <ProfileActionOption
                      icon="flag-outline"
                      title="Report post"
                      description="Tell us about content that breaks our rules."
                      colors={colors}
                      onPress={() =>
                        setActionSheet({
                          kind: "report-post",
                          post: actionSheet.post,
                        })
                      }
                    />
                    <ProfileActionOption
                      icon="eye-off-outline"
                      title="Hide post"
                      description="Remove this post from your view."
                      colors={colors}
                      onPress={() => {
                        const post = actionSheet.post;
                        setActionSheet(null);
                        void hidePost(post);
                      }}
                    />
                  </>
                )}
                <ProfileActionOption
                  icon="close-circle-outline"
                  title="Cancel"
                  description="Return to the feed."
                  colors={colors}
                  onPress={() => setActionSheet(null)}
                />
              </View>
            ) : actionSheet?.kind === "delete-post-confirm" ? (
              <View style={styles.profileActionSheetOptions}>
                <ProfileActionOption
                  icon="arrow-back-circle-outline"
                  title="Cancel"
                  description="Keep this post."
                  colors={colors}
                  onPress={() =>
                    setActionSheet({
                      kind: "post-options",
                      post: actionSheet.post,
                    })
                  }
                />
                <ProfileActionOption
                  icon="trash-outline"
                  title="Delete post"
                  description="This cannot be undone."
                  danger
                  colors={colors}
                  onPress={() => {
                    const post = actionSheet.post;
                    setActionSheet(null);
                    void performDeletePost(post);
                  }}
                />
              </View>
            ) : actionSheet?.kind === "comment-options" ? (
              <View style={styles.profileActionSheetOptions}>
                {actionSheet.comment.authorId === currentUserId ? (
                  <>
                    <ProfileActionOption
                      icon="create-outline"
                      title="Edit comment"
                      description="Update the text you posted."
                      colors={colors}
                      onPress={() => {
                        const comment = actionSheet.comment;
                        setActionSheet(null);
                        editComment(comment);
                      }}
                    />
                    <ProfileActionOption
                      icon="trash-outline"
                      title="Delete comment"
                      description="Remove your comment and its replies."
                      danger
                      colors={colors}
                      onPress={() =>
                        setActionSheet({
                          kind: "delete-comment-confirm",
                          comment: actionSheet.comment,
                        })
                      }
                    />
                  </>
                ) : (
                  <ProfileActionOption
                    icon="flag-outline"
                    title="Report comment"
                    description="Let us know about a problem with this comment."
                    colors={colors}
                    onPress={() => reportComment(actionSheet.comment)}
                  />
                )}
                <ProfileActionOption
                  icon="close-circle-outline"
                  title="Cancel"
                  description="Return to the conversation."
                  colors={colors}
                  onPress={() => setActionSheet(null)}
                />
              </View>
            ) : actionSheet?.kind === "delete-comment-confirm" ? (
              <View style={styles.profileActionSheetOptions}>
                <ProfileActionOption
                  icon="arrow-back-circle-outline"
                  title="Cancel"
                  description="Keep your comment."
                  colors={colors}
                  onPress={() =>
                    setActionSheet({
                      kind: "comment-options",
                      comment: actionSheet.comment,
                    })
                  }
                />
                <ProfileActionOption
                  icon="trash-outline"
                  title="Delete comment"
                  description="This cannot be undone."
                  danger
                  colors={colors}
                  onPress={() => {
                    const comment = actionSheet.comment;
                    setActionSheet(null);
                    void performDeleteComment(comment);
                  }}
                />
              </View>
            ) : actionSheet?.kind === "report-post" ||
              actionSheet?.kind === "report-comment" ? (
              <View style={styles.profileActionSheetOptions}>
                {reportReasons.map((item) => (
                  <ProfileActionOption
                    key={item.label}
                    icon={item.icon}
                    title={item.label}
                    description={item.description}
                    colors={colors}
                    onPress={() => void submitReportReason(item.label)}
                  />
                ))}
                <ProfileActionOption
                  icon="close-circle-outline"
                  title="Cancel"
                  description="Return without reporting."
                  colors={colors}
                  onPress={() => setActionSheet(null)}
                />
              </View>
            ) : null}
          </View>
        </View>
      </Modal>

      <Modal
        visible={shareModalPostId !== null}
        animationType="slide"
        transparent
        onRequestClose={closeShareModal}
      >
        <View style={styles.modalRoot}>
          <Pressable style={styles.modalBackdrop} onPress={closeShareModal} />

          <View
            style={[styles.shareSheet, { backgroundColor: colors.surface }]}
          >
            <View style={styles.sheetHeader}>
              <View style={styles.shareSheetTitleWrap}>
                {shareMode !== "menu" ? (
                  <Pressable
                    onPress={() => setShareMode("menu")}
                    hitSlop={8}
                    style={styles.shareBackButton}
                  >
                    <Ionicons
                      name="chevron-back"
                      size={22}
                      color={colors.textPrimary}
                    />
                  </Pressable>
                ) : null}
                <View style={styles.shareSheetTitleTextWrap}>
                  <Text
                    style={[styles.sheetTitle, { color: colors.textPrimary }]}
                  >
                    {shareMode === "menu"
                      ? "Share"
                      : shareMode === "room"
                        ? "Share to a room"
                        : "Share as a message"}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.shareSheetSubtitle,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {shareMode === "menu"
                      ? "Choose how you want to share this post"
                      : shareMode === "room"
                        ? "Select a room you are currently in"
                        : "Select a person from your direct messages"}
                  </Text>
                </View>
              </View>

              <Pressable onPress={closeShareModal} hitSlop={10}>
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </Pressable>
            </View>

            {shareMode === "menu" ? (
              <View style={styles.shareOptionList}>
                <ShareOption
                  icon="create-outline"
                  title="Share as a post"
                  description="Publish the post to your profile with its content and media."
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    const post = posts.find(
                      (item) => item.id === shareModalPostId,
                    );
                    if (post) void shareAsPost(post);
                  }}
                />
                <ShareOption
                  icon="radio-outline"
                  title="Share to a room"
                  description="Send the post, image or video into a room you joined."
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    setShareMode("room");
                    void loadShareRooms();
                  }}
                />
                <ShareOption
                  icon="chatbubble-ellipses-outline"
                  title="Share as a message"
                  description="Send it privately to someone in your direct messages."
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    setShareMode("message");
                    void loadDirectShareTargets();
                  }}
                />
                <ShareOption
                  icon="link-outline"
                  title="Copy link"
                  description="Copy a direct 1Go app link to this post."
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    const post = posts.find(
                      (item) => item.id === shareModalPostId,
                    );
                    if (post) void copyPostLink(post);
                  }}
                />
                <ShareOption
                  icon="ellipsis-horizontal-circle-outline"
                  title="More"
                  description="Use your device sharing options."
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    const post = posts.find(
                      (item) => item.id === shareModalPostId,
                    );
                    if (post) void shareMore(post);
                  }}
                />
              </View>
            ) : shareMode === "room" ? (
              <ScrollView
                style={styles.shareDestinationList}
                showsVerticalScrollIndicator={false}
              >
                {shareRoomsLoading ? (
                  <View style={styles.shareLoadingState}>
                    <ActivityIndicator color={colors.primary} />
                    <Text
                      style={[
                        styles.shareLoadingText,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Loading rooms…
                    </Text>
                  </View>
                ) : shareRooms.length ? (
                  shareRooms.map((room) => (
                    <Pressable
                      key={room.id}
                      disabled={shareSubmitting}
                      onPress={() => {
                        const post = posts.find(
                          (item) => item.id === shareModalPostId,
                        );
                        if (post) void shareToRoom(post, room.id);
                      }}
                      style={[
                        styles.shareDestinationRow,
                        {
                          borderBottomColor: colors.divider,
                          opacity: shareSubmitting ? 0.55 : 1,
                        },
                      ]}
                    >
                      <Image
                        source={
                          room.imageUrl
                            ? { uri: room.imageUrl }
                            : FALLBACK_AVATAR
                        }
                        style={styles.shareDestinationAvatar}
                        resizeMode="cover"
                        fadeDuration={0}
                      />
                      <View style={styles.shareDestinationTextWrap}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.shareDestinationName,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {room.name}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.shareDestinationMeta,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {room.people}{" "}
                          {room.people === 1 ? "person" : "people"}
                        </Text>
                      </View>
                      <Ionicons
                        name="send-outline"
                        size={20}
                        color={colors.primary}
                      />
                    </Pressable>
                  ))
                ) : (
                  <ShareEmptyState
                    icon="radio-outline"
                    title="No rooms yet"
                    text="Join a room before sharing a post there."
                    colors={colors}
                  />
                )}
              </ScrollView>
            ) : (
              <ScrollView
                style={styles.shareDestinationList}
                showsVerticalScrollIndicator={false}
              >
                {directShareLoading ? (
                  <View style={styles.shareLoadingState}>
                    <ActivityIndicator color={colors.primary} />
                    <Text
                      style={[
                        styles.shareLoadingText,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Loading your messages…
                    </Text>
                  </View>
                ) : directShareTargets.length ? (
                  directShareTargets.map((target) => (
                    <Pressable
                      key={target.userId}
                      disabled={shareSubmitting}
                      onPress={() => {
                        const post = posts.find(
                          (item) => item.id === shareModalPostId,
                        );
                        if (post) void shareToMessage(post, target);
                      }}
                      style={[
                        styles.shareDestinationRow,
                        {
                          borderBottomColor: colors.divider,
                          opacity: shareSubmitting ? 0.55 : 1,
                        },
                      ]}
                    >
                      <Image
                        source={
                          target.avatarUrl
                            ? { uri: target.avatarUrl }
                            : FALLBACK_AVATAR
                        }
                        style={styles.shareDestinationAvatar}
                        resizeMode="cover"
                        fadeDuration={0}
                      />
                      <View style={styles.shareDestinationTextWrap}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.shareDestinationName,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {target.name}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.shareDestinationMeta,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {target.username
                            ? `@${target.username}`
                            : "Direct message"}
                        </Text>
                      </View>
                      <Ionicons
                        name="send-outline"
                        size={20}
                        color={colors.primary}
                      />
                    </Pressable>
                  ))
                ) : (
                  <ShareEmptyState
                    icon="chatbubble-ellipses-outline"
                    title="No direct messages yet"
                    text="Start a private conversation before sharing a post here."
                    colors={colors}
                  />
                )}
              </ScrollView>
            )}

            {shareSubmitting ? (
              <View
                style={[
                  styles.shareBusyBar,
                  {
                    backgroundColor: colors.background,
                    borderTopColor: colors.divider,
                  },
                ]}
              >
                <ActivityIndicator size="small" color={colors.primary} />
                <Text
                  style={[
                    styles.shareBusyText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Sharing…
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  container: { flex: 1 },
  header: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  logo: { flexDirection: "row", alignItems: "flex-end" },
  logoOne: {
    fontSize: 40,
    lineHeight: 43,
    fontWeight: "900",
    fontStyle: "italic",
    letterSpacing: -4,
  },
  logoGoWrapper: { position: "relative", marginLeft: 1, paddingBottom: 3 },
  logoGo: {
    fontSize: 40,
    lineHeight: 43,
    fontWeight: "900",
    letterSpacing: -3,
  },
  logoAccentLine: {
    position: "absolute",
    left: 2,
    right: 2,
    bottom: 0,
    height: 2.5,
    borderRadius: 2,
  },
  headerActions: { flexDirection: "row", alignItems: "center" },
  headerIconButton: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  headerAvatar: {
    width: 39,
    height: 39,
    marginLeft: 7,
    borderRadius: 19.5,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  headerAvatarImage: { width: "100%", height: "100%" },
  feedTabs: { height: 53, flexDirection: "row", borderBottomWidth: 1 },
  feedTab: {
    width: 118,
    height: 53,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  feedTabText: { fontSize: 16, lineHeight: 21, fontWeight: "700" },
  feedTabActive: {
    position: "absolute",
    left: 17,
    right: 17,
    bottom: 0,
    height: 3,
    borderRadius: 3,
  },
  feedScroll: { flex: 1 },
  feedContent: { paddingBottom: 20 },
  liveSection: { paddingTop: 14, paddingBottom: 15, borderBottomWidth: 1 },
  liveHeading: { flexDirection: "row", alignItems: "center", marginBottom: 10 },
  liveIndicator: { width: 9, height: 9, borderRadius: 4.5, marginRight: 7 },
  liveHeadingText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "900",
    letterSpacing: -0.1,
  },
  liveRoomsContent: { gap: 10 },
  liveRoomCard: {
    width: 174,
    height: 112,
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
    position: "relative",
  },
  liveRoomImage: { width: "100%", height: "100%" },
  liveRoomOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(15, 23, 42, 0.58)",
  },
  liveRoomText: { position: "absolute", left: 12, right: 10, bottom: 10 },
  liveRoomName: {
    color: "#FFFFFF",
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "900",
    textShadowColor: "rgba(0,0,0,0.45)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  liveRoomPeople: {
    marginTop: 2,
    color: "#FFFFFF",
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "600",
  },
  post: { borderBottomWidth: 1, paddingTop: 14, paddingBottom: 3 },
  postHeader: { flexDirection: "row", alignItems: "center" },
  postAvatar: {
    width: 45,
    height: 45,
    borderRadius: 22.5,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  postAvatarImage: { width: "100%", height: "100%" },
  postIdentity: { flex: 1, minWidth: 0, marginLeft: 10 },
  postNameRow: { flexDirection: "row", alignItems: "center" },
  postName: {
    flexShrink: 1,
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: "800",
  },
  verifiedCircle: {
    width: 15,
    height: 15,
    borderRadius: 7.5,
    marginLeft: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  postMeta: { marginTop: 1, fontSize: 12, lineHeight: 17, fontWeight: "500" },
  postMenu: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  postText: {
    marginTop: 11,
    marginBottom: 11,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "600",
  },
  postMedia: {
    height: 174,
    borderRadius: 13,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(0,0,0,0.04)",
    marginHorizontal: 16,
  },
  postVideo: { width: "100%", height: "100%" },
  engagementRow: { minHeight: 52, flexDirection: "row", alignItems: "center" },
  engagementButton: {
    minWidth: 55,
    height: 40,
    flexDirection: "row",
    alignItems: "center",
  },
  engagementCount: {
    marginLeft: 5,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "600",
  },
  shareButton: {
    minWidth: 45,
    height: 40,
    flexDirection: "row",
    alignItems: "center",
  },
  shareCount: {
    marginLeft: 5,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "600",
  },
  roomAction: {
    height: 43,
    alignSelf: "flex-start",
    paddingHorizontal: 17,
    borderRadius: 22,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  roomActionText: {
    marginLeft: 7,
    color: "#FFFFFF",
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "800",
  },
  loadingState: {
    minHeight: 220,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 30,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: "600",
  },
  emptyState: {
    minHeight: 310,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 30,
    paddingTop: 36,
    paddingBottom: 36,
  },
  emptyIcon: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTitle: {
    marginTop: 14,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: "800",
    textAlign: "center",
  },
  emptyDescription: {
    marginTop: 7,
    maxWidth: 330,
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: "500",
    textAlign: "center",
  },
  retryButton: {
    marginTop: 16,
    minHeight: 42,
    paddingHorizontal: 20,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
  },
  retryButtonText: {
    color: "#FFFFFF",
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: "800",
  },
  commentModalRoot: { flex: 1, justifyContent: "flex-end" },
  commentModalBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.42)",
  },
  commentSheet: {
    flex: 1,
    maxHeight: "88%",
    minHeight: 240,
    width: "100%",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    overflow: "hidden",
  },
  commentSheetHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginTop: 9,
    marginBottom: 5,
  },
  commentSheetHeader: {
    minHeight: 62,
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
  },
  commentSheetTitleWrap: { flex: 1, minWidth: 0, marginRight: 14 },
  commentSheetTitle: { fontSize: 18, lineHeight: 24, fontWeight: "900" },
  commentSheetSubtitle: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
  },
  commentList: { flex: 1, minHeight: 0 },
  commentListContent: {
    flexGrow: 1,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 12,
  },
  commentRow: { flexDirection: "row", alignItems: "flex-start" },
  commentAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: "rgba(148,163,184,0.22)",
    marginTop: 1,
  },
  commentBubble: {
    flex: 1,
    minWidth: 0,
    marginLeft: 9,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 11,
    paddingTop: 9,
    paddingBottom: 8,
  },
  commentAuthorRow: { flexDirection: "row", alignItems: "center", minWidth: 0 },
  commentAuthor: {
    flexShrink: 1,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "800",
  },
  commentUsername: {
    flexShrink: 1,
    marginLeft: 6,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },
  commentBody: {
    marginTop: 4,
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: "500",
  },
  commentBottomRow: {
    marginTop: 7,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  commentTime: { fontSize: 10.8, lineHeight: 15, fontWeight: "500" },
  commentReplyButton: { flexDirection: "row", alignItems: "center" },
  commentReplyText: {
    marginLeft: 4,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "800",
  },
  commentLoadingState: {
    minHeight: 190,
    alignItems: "center",
    justifyContent: "center",
  },
  commentStateText: {
    marginTop: 5,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
    textAlign: "center",
  },
  commentEmptyState: {
    minHeight: 190,
    alignItems: "center",
    justifyContent: "center",
  },
  commentEmptyIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  commentEmptyTitle: {
    marginTop: 10,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "800",
  },
  replyingBar: {
    minHeight: 40,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
  },
  replyingBarTextWrap: {
    flex: 1,
    minWidth: 0,
    marginRight: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  replyingBarText: {
    marginLeft: 6,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "700",
  },
  commentComposer: {
    minHeight: 74,
    paddingHorizontal: 12,
    paddingTop: 9,
    paddingBottom: 11,
    borderTopWidth: 1,
    flexDirection: "row",
    alignItems: "flex-end",
  },
  commentInput: {
    flex: 1,
    minHeight: 44,
    maxHeight: 100,
    borderWidth: 1,
    borderRadius: 22,
    paddingHorizontal: 15,
    paddingVertical: 10,
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: "500",
  },
  commentSend: {
    width: 44,
    height: 44,
    marginLeft: 8,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  modalBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 10,
  },
  sheetTitle: { fontSize: 19, fontWeight: "900" },
  shareSheet: {
    maxHeight: "88%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 15,
    overflow: "hidden",
  },
  shareSheetTitleWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    marginRight: 14,
  },
  shareBackButton: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 4,
  },
  shareSheetTitleTextWrap: { flex: 1, minWidth: 0 },
  shareSheetSubtitle: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },
  shareOptionList: { paddingBottom: 10, gap: 9 },
  shareOption: {
    minHeight: 70,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  shareOptionIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  shareOptionTextWrap: { flex: 1, minWidth: 0, marginLeft: 12, marginRight: 8 },
  shareOptionTitle: { fontSize: 14, lineHeight: 19, fontWeight: "800" },
  shareOptionDescription: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },
  shareDestinationList: { maxHeight: 430 },
  shareDestinationRow: {
    minHeight: 68,
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 9,
    borderBottomWidth: 1,
  },
  shareDestinationAvatar: { width: 46, height: 46, borderRadius: 14 },
  shareDestinationTextWrap: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
    marginRight: 10,
  },
  shareDestinationName: { fontSize: 14, lineHeight: 19, fontWeight: "800" },
  shareDestinationMeta: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },
  shareEmptyState: {
    minHeight: 230,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 25,
  },
  shareEmptyIcon: {
    width: 54,
    height: 54,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  shareEmptyTitle: {
    marginTop: 11,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "800",
    textAlign: "center",
  },
  shareEmptyText: {
    marginTop: 5,
    fontSize: 12.5,
    lineHeight: 19,
    fontWeight: "500",
    textAlign: "center",
  },
  shareLoadingState: {
    minHeight: 170,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 22,
  },
  shareLoadingText: {
    marginTop: 8,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: "500",
  },
  shareBusyBar: {
    minHeight: 44,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: 8,
    borderRadius: 12,
  },
  shareBusyText: {
    marginLeft: 8,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "600",
  },
  profileActionSheet: {
    width: "100%",
    maxHeight: "78%",
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingHorizontal: 18,
    paddingTop: 9,
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
  },
  profileActionSheetHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 13,
  },
  profileActionSheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingBottom: 14,
  },
  profileActionSheetHeadingWrap: { flex: 1, minWidth: 0, paddingRight: 10 },
  profileActionSheetTitle: { fontSize: 18, lineHeight: 24, fontWeight: "900" },
  profileActionSheetSubtitle: {
    marginTop: 3,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
  },
  profileActionSheetClose: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  profileActionSheetOptions: { paddingBottom: 3, gap: 9 },
  profileActionOption: {
    minHeight: 66,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 9,
    flexDirection: "row",
    alignItems: "center",
  },
  profileActionOptionIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  profileActionOptionTextWrap: {
    flex: 1,
    minWidth: 0,
    marginLeft: 11,
    marginRight: 8,
  },
  profileActionOptionTitle: {
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: "800",
  },
  profileActionOptionDescription: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: "500",
  },
});
