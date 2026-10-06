import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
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
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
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
  mediaType: string | null;
  likes: number;
  comments: number;
  shares: number;
  likedByMe: boolean;
  room: Room | null;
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
};

type CommentNode = CommentItem & {
  children: CommentNode[];
};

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

  if (value.includes(publicMarker)) {
    return decodeURIComponent(value.split(publicMarker)[1] || "");
  }

  if (value.includes(signMarker)) {
    return decodeURIComponent(value.split(signMarker)[1]?.split("?")[0] || "");
  }

  return value.replace(/^\/+/, "");
}

async function resolvePrivateUrl(
  bucket: string,
  value: string | null | undefined,
) {
  if (!value) return null;

  if (/^https?:\/\//i.test(value)) {
    return value;
  }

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

  rows.forEach((row) => {
    byId.set(row.id, {
      ...row,
      children: [],
    });
  });

  rows.forEach((row) => {
    const node = byId.get(row.id);
    if (!node) return;

    if (row.parentCommentId && byId.has(row.parentCommentId)) {
      byId.get(row.parentCommentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  });

  return roots;
}

function PostVideo({ uri, colors }: { uri: string; colors: ThemeColors }) {
  const player = useVideoPlayer(uri);

  return (
    <View
      style={[
        styles.postMedia,
        {
          backgroundColor: colors.disabledBackground,
        },
      ]}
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
        source={room.imageUrl ? { uri: room.imageUrl } : FALLBACK_AVATAR}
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

function PostCard({
  post,
  colors,
  horizontalPadding,
  onLike,
  onComment,
  onShare,
}: {
  post: Post;
  colors: ThemeColors;
  horizontalPadding: number;
  onLike: () => void;
  onComment: () => void;
  onShare: () => void;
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
        {
          backgroundColor: colors.surface,
          borderBottomColor: colors.divider,
        },
      ]}
    >
      <View
        style={[
          styles.postHeader,
          {
            paddingHorizontal: horizontalPadding,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${post.name}`}
          onPress={openAuthor}
          style={[
            styles.postAvatar,
            {
              backgroundColor: colors.background,
              borderColor: colors.border,
            },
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
              style={[
                styles.postName,
                {
                  color: colors.textPrimary,
                },
              ]}
            >
              {post.name}
            </Text>

            {post.verified ? (
              <View
                style={[
                  styles.verifiedCircle,
                  {
                    backgroundColor: colors.primary,
                  },
                ]}
              >
                <Ionicons name="checkmark" size={10} color="#FFFFFF" />
              </View>
            ) : null}
          </View>

          <Text
            style={[
              styles.postMeta,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            {post.username || "1Go"} · {post.time}
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Post options"
          hitSlop={10}
          style={styles.postMenu}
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
          <Text
            style={[
              styles.postText,
              {
                color: colors.textPrimary,
              },
            ]}
          >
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
        <View
          style={{
            paddingHorizontal: horizontalPadding,
            paddingTop: 11,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${post.room.name}`}
            onPress={() => router.push(`/(app)/room-chat/${post.room!.id}`)}
            style={({ pressed }) => [
              styles.roomAction,
              {
                backgroundColor: colors.primary,
                opacity: pressed ? 0.9 : 1,
              },
            ]}
          >
            <Ionicons name="chatbubbles-outline" size={17} color="#FFFFFF" />
            <Text style={styles.roomActionText}>
              {post.room.status === "active" ? "Join Room" : "Open Room"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View
        style={[
          styles.engagementRow,
          {
            paddingHorizontal: horizontalPadding,
          },
        ]}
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
              {
                color: post.likedByMe ? colors.primary : colors.textSecondary,
              },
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
            style={[
              styles.engagementCount,
              {
                color: colors.textSecondary,
              },
            ]}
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
            <Text
              style={[
                styles.shareCount,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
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
  onReply,
}: {
  node: CommentNode;
  depth: number;
  colors: ThemeColors;
  onReply: (comment: CommentItem) => void;
}) {
  const indentation = Math.min(72, depth * 18);

  return (
    <View
      style={{
        paddingLeft: indentation,
        paddingRight: 2,
        marginBottom: 14,
      }}
    >
      <View style={styles.commentRow}>
        <Image
          source={node.avatarUrl ? { uri: node.avatarUrl } : FALLBACK_AVATAR}
          style={styles.commentAvatar}
          resizeMode="cover"
          fadeDuration={0}
        />

        <View
          style={[
            styles.commentBubble,
            {
              backgroundColor: colors.background,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.commentAuthorRow}>
            <Text
              numberOfLines={1}
              style={[
                styles.commentAuthor,
                {
                  color: colors.textPrimary,
                },
              ]}
            >
              {node.authorName}
            </Text>

            {node.authorUsername ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.commentUsername,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                {node.authorUsername}
              </Text>
            ) : null}
          </View>

          <Text
            style={[
              styles.commentBody,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            {node.body}
          </Text>

          <View style={styles.commentBottomRow}>
            <Text
              style={[
                styles.commentTime,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              {formatRelativeTime(node.createdAt)}
            </Text>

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
                style={[
                  styles.commentReplyText,
                  {
                    color: colors.primary,
                  },
                ]}
              >
                Reply
              </Text>
            </Pressable>
          </View>
        </View>
      </View>

      {node.children.length
        ? node.children.map((child) => (
            <CommentNodeView
              key={child.id}
              node={child}
              depth={depth + 1}
              colors={colors}
              onReply={onReply}
            />
          ))
        : null}
    </View>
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
  colors,
  onClose,
  onChangeText,
  onSubmit,
  onReply,
  onCancelReply,
}: {
  visible: boolean;
  post: Post | null;
  comments: CommentItem[];
  loading: boolean;
  submitting: boolean;
  commentText: string;
  replyTarget: CommentItem | null;
  colors: ThemeColors;
  onClose: () => void;
  onChangeText: (value: string) => void;
  onSubmit: () => void;
  onReply: (comment: CommentItem) => void;
  onCancelReply: () => void;
}) {
  const tree = useMemo(() => buildCommentTree(comments), [comments]);
  const canSubmit = Boolean(commentText.trim()) && !submitting;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.commentModalRoot}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <Pressable style={styles.commentModalBackdrop} onPress={onClose} />

        <View
          style={[
            styles.commentSheet,
            {
              backgroundColor: colors.surface,
            },
          ]}
        >
          <View
            style={[
              styles.commentSheetHandle,
              {
                backgroundColor: colors.border,
              },
            ]}
          />

          <View
            style={[
              styles.commentSheetHeader,
              {
                borderBottomColor: colors.divider,
              },
            ]}
          >
            <View style={styles.commentSheetTitleWrap}>
              <Text
                style={[
                  styles.commentSheetTitle,
                  {
                    color: colors.textPrimary,
                  },
                ]}
              >
                Comments
              </Text>
              {post ? (
                <Text
                  numberOfLines={1}
                  style={[
                    styles.commentSheetSubtitle,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  {post.name}
                </Text>
              ) : null}
            </View>

            <Pressable onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={24} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView
            style={styles.commentList}
            contentContainerStyle={styles.commentListContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {loading ? (
              <View style={styles.commentLoadingState}>
                <ActivityIndicator color={colors.primary} />
                <Text
                  style={[
                    styles.commentStateText,
                    {
                      color: colors.textSecondary,
                    },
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
                  onReply={onReply}
                />
              ))
            ) : (
              <View style={styles.commentEmptyState}>
                <View
                  style={[
                    styles.commentEmptyIcon,
                    {
                      backgroundColor: colors.background,
                    },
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
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  No comments yet
                </Text>
                <Text
                  style={[
                    styles.commentStateText,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Start the conversation.
                </Text>
              </View>
            )}
          </ScrollView>

          {replyTarget ? (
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
                    {
                      color: colors.textSecondary,
                    },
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
              value={commentText}
              onChangeText={onChangeText}
              placeholder={replyTarget ? "Write a reply…" : "Write a comment…"}
              placeholderTextColor={colors.textSecondary}
              multiline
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
              accessibilityLabel={replyTarget ? "Send reply" : "Send comment"}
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
                  name="send"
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

  const commentPost = useMemo(
    () => posts.find((post) => post.id === commentModalPostId) ?? null,
    [commentModalPostId, posts],
  );

  const updatePost = useCallback(
    (postId: string, updater: (post: Post) => Post) => {
      setPosts((current) =>
        current.map((post) => (post.id === postId ? updater(post) : post)),
      );
    },
    [],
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

      const [profileResult, followResult, interestResult, blockResult] =
        await Promise.all([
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
            .or(
              `blocker_id.eq.${currentUserId},blocked_id.eq.${currentUserId}`,
            ),
        ]);

      if (profileResult.error) throw profileResult.error;
      if (followResult.error) throw followResult.error;
      if (interestResult.error) throw interestResult.error;
      if (blockResult.error) throw blockResult.error;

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
        if (followedOrganizationsResult.error) {
          throw followedOrganizationsResult.error;
        }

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

      const mediaMap = new Map<string, RawPost>();
      ((mediaResult.data ?? []) as any[]).forEach((media) => {
        const postId = String(media.post_id);
        if (!mediaMap.has(postId)) {
          mediaMap.set(postId, media);
        }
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
            const startsAt = parseDate(rawRoom?.start_time);
            const expiresAt = parseDate(rawRoom?.expires_at);
            const now = Date.now();

            if (startsAt && startsAt > now) {
              room.status = "upcoming";
            } else if (expiresAt && expiresAt <= now) {
              room.status = "active";
            } else {
              room.status = safeString(rawRoom?.status, "active");
            }
          }

          const createdAt =
            safeString(row.created_at) || new Date().toISOString();
          const likes = likeCountMap.get(id) ?? 0;
          const comments = commentCountMap.get(id) ?? 0;
          const shares = shareCountMap.get(id) ?? 0;
          const topicId = safeString(row.topic_id);

          const ageHours = Math.max(
            0,
            (Date.now() - parseDate(createdAt)) / 3_600_000,
          );
          const recencyScore = Math.max(0, 18 - Math.min(18, ageHours));
          const engagementScore = likes * 0.35 + comments * 1.25 + shares * 0.9;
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
            mediaType: safeString(media?.media_type) || null,
            likes,
            comments,
            shares,
            likedByMe: likedByMe.has(id),
            room,
            score,
            topicName: topicNameMap.get(topicId) || null,
          } as Post & { topicName: string | null };
        }),
      );

      const finalPosts = prepared
        .filter((post): post is Post & { topicName: string | null } =>
          Boolean(post),
        )
        .sort((a, b) => {
          if (activeFeed === "following") {
            return parseDate(b.createdAt) - parseDate(a.createdAt);
          }

          return b.score - a.score;
        })
        .slice(0, MAX_FEED_POSTS)
        .map((post) => {
          const { topicName: _topicName, ...cleanPost } = post;
          return cleanPost;
        });

      setPosts(finalPosts);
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

    const run = async () => {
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
      const insertPayload: Record<string, string> = {
        post_id: commentModalPostId,
        author_id: currentUserId,
        body,
      };

      if (replyTarget?.id) {
        insertPayload.parent_comment_id = replyTarget.id;
      }

      const { error } = await supabase.from("comments").insert(insertPayload);

      if (error) throw error;

      setCommentText("");
      setReplyTarget(null);
      await loadComments(commentModalPostId);
    } catch (error) {
      console.error("[1Go For You] Comment insert failed:", error);
      Alert.alert(
        "Could not add comment",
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
    loadComments,
    replyTarget,
  ]);

  const sharePost = useCallback(
    async (post: Post) => {
      if (!currentUserId) return;

      try {
        const message = post.text
          ? `Check out this post on 1Go:\n\n${post.text}`
          : `Check out ${post.name}'s post on 1Go.`;

        const result = await Share.share({ message });

        if (result.action !== Share.sharedAction) return;

        const { error } = await supabase.from("post_shares").insert({
          post_id: post.id,
          user_id: currentUserId,
        });

        if (error) throw error;

        updatePost(post.id, (current) => ({
          ...current,
          shares: current.shares + 1,
        }));
      } catch (error) {
        console.error("[1Go For You] Share failed:", error);
        Alert.alert(
          "Could not share post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, updatePost],
  );

  const closeComments = useCallback(() => {
    setCommentModalPostId(null);
    setCommentText("");
    setComments([]);
    setReplyTarget(null);
    setCommentLoading(false);
    setCommentSubmitting(false);
  }, []);

  return (
    <SafeAreaView
      style={[
        styles.safeArea,
        {
          backgroundColor: colors.background,
        },
      ]}
      edges={["top"]}
    >
      <View style={styles.container}>
        <View
          style={[
            styles.header,
            {
              paddingHorizontal: horizontalPadding,
            },
          ]}
        >
          <View style={styles.logo}>
            <Text
              style={[
                styles.logoOne,
                {
                  color: colors.primary,
                },
              ]}
            >
              1
            </Text>

            <View style={styles.logoGoWrapper}>
              <Text
                style={[
                  styles.logoGo,
                  {
                    color: colors.textPrimary,
                  },
                ]}
              >
                Go
              </Text>

              <View
                style={[
                  styles.logoAccentLine,
                  {
                    backgroundColor: colors.accent,
                  },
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
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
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

        <View
          style={[
            styles.feedTabs,
            {
              borderBottomColor: colors.divider,
            },
          ]}
        >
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
                  {
                    backgroundColor: colors.primary,
                  },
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
                  {
                    backgroundColor: colors.primary,
                  },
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
                {
                  borderBottomColor: colors.divider,
                },
              ]}
            >
              <View
                style={[
                  styles.liveHeading,
                  {
                    paddingHorizontal: horizontalPadding,
                  },
                ]}
              >
                <View
                  style={[
                    styles.liveIndicator,
                    {
                      backgroundColor: liveColor,
                    },
                  ]}
                />
                <Text
                  style={[
                    styles.liveHeadingText,
                    {
                      color: colors.textPrimary,
                    },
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
                style={[
                  styles.loadingText,
                  {
                    color: colors.textSecondary,
                  },
                ]}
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
              <Text
                style={[
                  styles.emptyTitle,
                  {
                    color: colors.textPrimary,
                  },
                ]}
              >
                Feed unavailable
              </Text>
              <Text
                style={[
                  styles.emptyDescription,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                {errorText}
              </Text>
              <Pressable
                onPress={() => void refreshAll()}
                style={[
                  styles.retryButton,
                  {
                    backgroundColor: colors.primary,
                  },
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
                onShare={() => void sharePost(post)}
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
              <Text
                style={[
                  styles.emptyTitle,
                  {
                    color: colors.textPrimary,
                  },
                ]}
              >
                {activeFeed === "following"
                  ? "No posts from people you follow"
                  : "Nothing to show yet"}
              </Text>
              <Text
                style={[
                  styles.emptyDescription,
                  {
                    color: colors.textSecondary,
                  },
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
        colors={colors}
        onClose={closeComments}
        onChangeText={setCommentText}
        onSubmit={() => void submitComment()}
        onReply={(comment) => setReplyTarget(comment)}
        onCancelReply={() => setReplyTarget(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },

  container: {
    flex: 1,
  },

  header: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  logo: {
    flexDirection: "row",
    alignItems: "flex-end",
  },

  logoOne: {
    fontSize: 40,
    lineHeight: 43,
    fontWeight: "900",
    fontStyle: "italic",
    letterSpacing: -4,
  },

  logoGoWrapper: {
    position: "relative",
    marginLeft: 1,
    paddingBottom: 3,
  },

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

  headerActions: {
    flexDirection: "row",
    alignItems: "center",
  },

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

  headerAvatarImage: {
    width: "100%",
    height: "100%",
  },

  feedTabs: {
    height: 53,
    flexDirection: "row",
    borderBottomWidth: 1,
  },

  feedTab: {
    width: 118,
    height: 53,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },

  feedTabText: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: "700",
  },

  feedTabActive: {
    position: "absolute",
    left: 17,
    right: 17,
    bottom: 0,
    height: 3,
    borderRadius: 3,
  },

  feedScroll: {
    flex: 1,
  },

  feedContent: {
    paddingBottom: 20,
  },

  liveSection: {
    paddingTop: 14,
    paddingBottom: 15,
    borderBottomWidth: 1,
  },

  liveHeading: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 10,
  },

  liveIndicator: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    marginRight: 7,
  },

  liveHeadingText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "900",
    letterSpacing: -0.1,
  },

  liveRoomsContent: {
    gap: 10,
  },

  liveRoomCard: {
    width: 174,
    height: 112,
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
    position: "relative",
  },

  liveRoomImage: {
    width: "100%",
    height: "100%",
  },

  liveRoomOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(15, 23, 42, 0.58)",
  },

  liveRoomText: {
    position: "absolute",
    left: 12,
    right: 10,
    bottom: 10,
  },

  liveRoomName: {
    color: "#FFFFFF",
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "900",
    textShadowColor: "rgba(0,0,0,0.45)",
    textShadowOffset: {
      width: 0,
      height: 1,
    },
    textShadowRadius: 2,
  },

  liveRoomPeople: {
    marginTop: 2,
    color: "#FFFFFF",
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "600",
  },

  post: {
    borderBottomWidth: 1,
    paddingTop: 14,
    paddingBottom: 3,
  },

  postHeader: {
    flexDirection: "row",
    alignItems: "center",
  },

  postAvatar: {
    width: 45,
    height: 45,
    borderRadius: 22.5,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },

  postAvatarImage: {
    width: "100%",
    height: "100%",
  },

  postIdentity: {
    flex: 1,
    minWidth: 0,
    marginLeft: 10,
  },

  postNameRow: {
    flexDirection: "row",
    alignItems: "center",
  },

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

  postMeta: {
    marginTop: 1,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
  },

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

  postVideo: {
    width: "100%",
    height: "100%",
  },

  engagementRow: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
  },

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

  commentModalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },

  commentModalBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.42)",
  },

  commentSheet: {
    maxHeight: "88%",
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

  commentSheetTitleWrap: {
    flex: 1,
    minWidth: 0,
    marginRight: 14,
  },

  commentSheetTitle: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: "900",
  },

  commentSheetSubtitle: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
  },

  commentList: {
    flexGrow: 0,
  },

  commentListContent: {
    paddingHorizontal: 14,
    paddingTop: 15,
    paddingBottom: 12,
  },

  commentRow: {
    flexDirection: "row",
    alignItems: "flex-start",
  },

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

  commentAuthorRow: {
    flexDirection: "row",
    alignItems: "center",
    minWidth: 0,
  },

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

  commentTime: {
    fontSize: 10.8,
    lineHeight: 15,
    fontWeight: "500",
  },

  commentReplyButton: {
    flexDirection: "row",
    alignItems: "center",
  },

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
});
