// import React, {
//   memo,
//   useCallback,
//   useEffect,
//   useMemo,
//   useRef,
//   useState,
// } from "react";
// import {
//   ActivityIndicator,
//   Alert,
//   BackHandler,
//   FlatList,
//   Image,
//   KeyboardAvoidingView,
//   Linking,
//   Modal,
//   Platform,
//   Pressable,
//   ScrollView,
//   Share,
//   StyleSheet,
//   Text,
//   TextInput,
//   TouchableOpacity,
//   useColorScheme,
//   useWindowDimensions,
//   View,
// } from "react-native";
// import {
//   CameraView,
//   useCameraPermissions,
//   useMicrophonePermissions,
// } from "expo-camera";
// import * as Clipboard from "expo-clipboard";
// import * as DocumentPicker from "expo-document-picker";
// import * as ImagePicker from "expo-image-picker";
// import * as Location from "expo-location";
// import { File } from "expo-file-system";
// import {
//   AudioModule,
//   RecordingPresets,
//   setAudioModeAsync,
//   useAudioPlayer,
//   useAudioPlayerStatus,
//   useAudioRecorder,
// } from "expo-audio";
// import { useVideoPlayer, VideoView } from "expo-video";
// import { Ionicons } from "@expo/vector-icons";
// import { router, useLocalSearchParams, useFocusEffect } from "expo-router";
// import {
//   SafeAreaView,
//   useSafeAreaInsets,
// } from "react-native-safe-area-context";

// import { supabase } from "@/lib/supabase";
// import { themes, type ThemeColors } from "@/theme/colors";

// type Profile = {
//   id: string;
//   full_name?: string | null;
//   username?: string | null;
//   avatar_url?: string | null;
//   [key: string]: any;
// };

// type Chat = {
//   id: string;
//   chat_type?: string | null;
//   name?: string | null;
//   image_url?: string | null;
//   created_by?: string | null;
//   created_at: string;
// };

// type PrivateMeta = {
//   replyToId?: string | null;
//   replyToSnapshot?: {
//     senderName: string;
//     body: string;
//     type: string;
//   } | null;
//   reactions?: Record<string, string[]>;
//   editedAt?: string | null;
//   deleted?: boolean;
//   kind?: "document" | "location" | "event" | "call" | null;
//   payload?: Record<string, any>;
// };

// type Message = {
//   id: string;
//   chat_id: string;
//   sender_id: string;
//   message_type: "text" | "image" | "audio" | "video" | string;
//   rawBody: string | null;
//   body: string | null;
//   media_url: string | null;
//   created_at: string;
//   read_at: string | null;
//   meta: PrivateMeta;
//   sender?: Profile | null;
//   optimistic?: boolean;
// };

// type MediaAsset = {
//   uri: string;
//   mimeType?: string | null;
//   width?: number;
//   height?: number;
//   name?: string;
// };

// type ListItem =
//   | { kind: "date"; id: string; label: string }
//   | { kind: "message"; id: string; message: Message };

// const STORAGE_BUCKET = "room-media";
// const SIGNED_URL_SECONDS = 60 * 60;
// const MAX_MESSAGES = 300;
// const CACHE_LIMIT = 20;
// const META_MARKER = "\u20631GO_PRIVATE_META:";
// const META_SEPARATOR = "\u2063";
// const FALLBACK_AVATAR = require("@/assets/images/icon.png");

// const reactionChoices = ["❤️", "😂", "👍", "😮", "😢", "🔥"];

// const cache = new Map<
//   string,
//   {
//     chat: Chat | null;
//     otherPerson: Profile | null;
//     messages: Message[];
//     savedAt: number;
//   }
// >();

// function pickString(value: any, keys: string[], fallback = "") {
//   for (const key of keys) {
//     const candidate = value?.[key];
//     if (typeof candidate === "string" && candidate.trim())
//       return candidate.trim();
//   }
//   return fallback;
// }

// function profileName(profile: Profile | null | undefined) {
//   return pickString(
//     profile,
//     ["display_name", "full_name", "name", "username", "first_name"],
//     "User",
//   );
// }

// function profileUsername(profile: Profile | null | undefined) {
//   const value = pickString(profile, ["username", "user_name", "handle"], "");
//   return value.replace(/^@+/, "");
// }

// function profileAvatar(profile: Profile | null | undefined) {
//   return (
//     pickString(
//       profile,
//       ["avatar_url", "photo_url", "profile_image", "image_url", "avatar"],
//       "",
//     ) || null
//   );
// }

// function encodeBody(body: string, meta: PrivateMeta = {}) {
//   const hasMeta = Object.keys(meta).length > 0;
//   if (!hasMeta) return body;
//   return `${META_MARKER}${encodeURIComponent(JSON.stringify(meta))}${META_SEPARATOR}${body}`;
// }

// function decodeBody(raw: string | null): {
//   body: string | null;
//   meta: PrivateMeta;
// } {
//   if (typeof raw !== "string") return { body: null, meta: {} };
//   if (!raw.startsWith(META_MARKER)) return { body: raw, meta: {} };
//   const separator = raw.indexOf(META_SEPARATOR, META_MARKER.length);
//   if (separator < 0) return { body: raw, meta: {} };
//   try {
//     const encoded = raw.slice(META_MARKER.length, separator);
//     const body = raw.slice(separator + META_SEPARATOR.length);
//     const meta = JSON.parse(decodeURIComponent(encoded));
//     return { body, meta: meta && typeof meta === "object" ? meta : {} };
//   } catch {
//     return { body: raw, meta: {} };
//   }
// }

// function displayBody(message: Message) {
//   if (message.meta.deleted) return "This message was deleted";
//   if (message.meta.kind === "document")
//     return message.meta.payload?.name || "Document";
//   if (message.meta.kind === "location")
//     return message.meta.payload?.label || "Location";
//   if (message.meta.kind === "event")
//     return message.meta.payload?.title || "Event";
//   if (message.meta.kind === "call")
//     return message.meta.payload?.label || "Call";
//   if (message.message_type === "image") return message.body || "Photo";
//   if (message.message_type === "audio") return "Voice message";
//   if (message.message_type === "video") return message.body || "Video";
//   return message.body || "";
// }

// function formatTime(value: string) {
//   return new Date(value).toLocaleTimeString([], {
//     hour: "2-digit",
//     minute: "2-digit",
//   });
// }

// function formatDate(value: string) {
//   return new Date(value).toLocaleDateString([], {
//     day: "numeric",
//     month: "short",
//   });
// }

// function dateKey(value: string) {
//   return new Date(value).toDateString();
// }

// function dateLabel(value: string) {
//   const date = new Date(value);
//   const today = new Date();
//   const yesterday = new Date();
//   yesterday.setDate(today.getDate() - 1);
//   if (date.toDateString() === today.toDateString()) return "Today";
//   if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
//   return date.toLocaleDateString([], {
//     day: "numeric",
//     month: "long",
//     year: "numeric",
//   });
// }

// function isEmojiOnly(value: string) {
//   const trimmed = value.trim();
//   if (!trimmed) return false;
//   let found = false;
//   for (const char of trimmed) {
//     const code = char.codePointAt(0);
//     if (
//       !code ||
//       code === 0xfe0f ||
//       code === 0x200d ||
//       (code >= 0x1f3fb && code <= 0x1f3ff)
//     )
//       continue;
//     if (!(
//       (code >= 0x1f000 && code <= 0x1faff) ||
//       (code >= 0x2600 && code <= 0x27ff)
//     ))
//       return false;
//     found = true;
//   }
//   return found;
// }

// function normalizeMessage(row: any, profile?: Profile | null): Message {
//   const decoded = decodeBody(row.message_body ?? null);
//   return {
//     id: row.id,
//     chat_id: row.chat_id,
//     sender_id: row.sender_id,
//     message_type: row.message_type,
//     rawBody: row.message_body ?? null,
//     body: decoded.body,
//     media_url: row.media_url ?? null,
//     created_at: row.created_at,
//     read_at: row.read_at ?? null,
//     meta: decoded.meta,
//     sender: profile ?? null,
//   };
// }

// function makeOptimisticMessage(params: {
//   chatId: string;
//   senderId: string;
//   type: string;
//   body: string | null;
//   mediaUrl?: string | null;
//   sender: Profile | null;
//   replyTo?: {
//     id: string;
//     senderName: string;
//     body: string;
//     type: string;
//   } | null;
// }) {
//   const tempId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2)}`;
//   const meta: PrivateMeta = params.replyTo
//     ? { replyToId: params.replyTo.id, replyToSnapshot: params.replyTo }
//     : {};
//   return normalizeMessage(
//     {
//       id: tempId,
//       chat_id: params.chatId,
//       sender_id: params.senderId,
//       message_type: params.type,
//       message_body: encodeBody(params.body || "", meta),
//       media_url: params.mediaUrl ?? null,
//       created_at: new Date().toISOString(),
//       read_at: null,
//     },
//     params.sender,
//   );
// }

// async function signMedia(value: string | null) {
//   if (!value) return null;
//   if (/^https?:\/\//i.test(value)) return value;
//   const { data, error } = await supabase.storage
//     .from(STORAGE_BUCKET)
//     .createSignedUrl(value, SIGNED_URL_SECONDS);
//   if (error) {
//     console.warn("[1Go] Media URL error:", error.message);
//     return null;
//   }
//   return data?.signedUrl ?? null;
// }

// async function uploadBinary(uri: string, path: string, contentType: string) {
//   const localFile = new File(uri);
//   const size = localFile.size;
//   const arrayBuffer = await localFile.arrayBuffer();
//   if (!size || size < 1000 || arrayBuffer.byteLength < 1000) {
//     throw new Error("The selected file appears to be empty or invalid.");
//   }
//   const { error } = await supabase.storage
//     .from(STORAGE_BUCKET)
//     .upload(path, arrayBuffer, {
//       contentType,
//       cacheControl: "3600",
//       upsert: false,
//     });
//   if (error) throw error;
//   return path;
// }

// function AudioBubble({
//   uri,
//   own,
//   colors,
// }: {
//   uri: string;
//   own: boolean;
//   colors: ThemeColors;
// }) {
//   const player = useAudioPlayer(uri || null, {
//     updateInterval: 250,
//     downloadFirst: true,
//   });
//   const status = useAudioPlayerStatus(player);
//   const duration = status.duration || 0;
//   const current = Math.min(
//     status.currentTime || 0,
//     duration || Number.MAX_SAFE_INTEGER,
//   );
//   const progress = duration > 0 ? Math.min(1, current / duration) : 0;
//   const fmt = (seconds: number) => {
//     const total = Math.max(0, Math.floor(seconds));
//     return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
//   };
//   return (
//     <Pressable
//       onPress={() => {
//         if (status.playing) player.pause();
//         else {
//           if (duration > 0 && current >= duration - 0.25) void player.seekTo(0);
//           player.play();
//         }
//       }}
//       style={[
//         styles.audioBubble,
//         {
//           backgroundColor: own ? colors.primary : colors.surface,
//           borderColor: own ? colors.primary : colors.border,
//         },
//       ]}
//     >
//       <View
//         style={[
//           styles.audioPlay,
//           {
//             backgroundColor: own
//               ? "rgba(255,255,255,.18)"
//               : colors.disabledBackground,
//           },
//         ]}
//       >
//         <Ionicons
//           name={status.playing ? "pause" : "play"}
//           size={15}
//           color={own ? "#fff" : colors.primary}
//         />
//       </View>
//       <View style={styles.audioContent}>
//         <View style={styles.audioTitleLine}>
//           <Text
//             style={[
//               styles.audioTitle,
//               { color: own ? "#fff" : colors.textPrimary },
//             ]}
//           >
//             Voice message
//           </Text>
//           <Text
//             style={[
//               styles.audioTime,
//               { color: own ? "rgba(255,255,255,.8)" : colors.textSecondary },
//             ]}
//           >
//             {fmt(status.playing || current > 0 ? current : duration)}
//           </Text>
//         </View>
//         <View
//           style={[
//             styles.audioTrack,
//             {
//               backgroundColor: own
//                 ? "rgba(255,255,255,.25)"
//                 : colors.disabledBackground,
//             },
//           ]}
//         >
//           <View
//             style={[
//               styles.audioFill,
//               {
//                 width: `${Math.max(progress * 100, status.playing ? 4 : 0)}%`,
//                 backgroundColor: own ? "#fff" : colors.primary,
//               },
//             ]}
//           />
//         </View>
//       </View>
//     </Pressable>
//   );
// }

// function VideoBubble({
//   uri,
//   own,
//   colors,
// }: {
//   uri: string;
//   own: boolean;
//   colors: ThemeColors;
// }) {
//   const player = useVideoPlayer(uri);
//   return (
//     <View
//       style={[
//         styles.videoBubble,
//         {
//           backgroundColor: own ? colors.primary : colors.surface,
//           borderColor: colors.border,
//         },
//       ]}
//     >
//       <VideoView
//         player={player}
//         style={styles.videoView}
//         contentFit="contain"
//       />
//     </View>
//   );
// }

// const MessageBubble = memo(function MessageBubble({
//   item,
//   own,
//   colors,
//   mediaUrl,
//   onLongPress,
//   onReply,
//   onImage,
// }: {
//   item: Message;
//   own: boolean;
//   colors: ThemeColors;
//   mediaUrl: string | null;
//   onLongPress: (item: Message) => void;
//   onReply: (item: Message) => void;
//   onImage: (item: Message, url: string) => void;
// }) {
//   const gestureStart = useRef({ x: 0, y: 0 });
//   const replyTriggered = useRef(false);
//   const body = displayBody(item);
//   const emoji =
//     item.message_type === "text" && !item.meta.deleted && isEmojiOnly(body);
//   const reactions = item.meta.reactions || {};
//   const reply = item.meta.replyToSnapshot;
//   const activity =
//     item.message_type === "text" && item.meta.kind ? item.meta : null;

//   const responder = useMemo(
//     () => ({
//       onStartShouldSetResponder: () => false,
//       onMoveShouldSetResponder: (e: any) => {
//         const dx = e.nativeEvent.pageX - gestureStart.current.x;
//         const dy = e.nativeEvent.pageY - gestureStart.current.y;
//         return dx < -16 && Math.abs(dx) > Math.abs(dy) * 1.2;
//       },
//       onResponderGrant: (e: any) => {
//         gestureStart.current = {
//           x: e.nativeEvent.pageX,
//           y: e.nativeEvent.pageY,
//         };
//         replyTriggered.current = false;
//       },
//       onResponderMove: (e: any) => {
//         const dx = e.nativeEvent.pageX - gestureStart.current.x;
//         if (dx < -55 && !replyTriggered.current) {
//           replyTriggered.current = true;
//           onReply(item);
//         }
//       },
//       onResponderRelease: () => {
//         replyTriggered.current = false;
//       },
//       onResponderTerminate: () => {
//         replyTriggered.current = false;
//       },
//     }),
//     [item, onReply],
//   );

//   const reactionPills = Object.entries(reactions).filter(
//     ([, users]) => Array.isArray(users) && users.length,
//   );

//   return (
//     <View
//       {...responder}
//       style={[styles.messageRow, own ? styles.rowOwn : styles.rowOther]}
//     >
//       <Pressable
//         onLongPress={() => onLongPress(item)}
//         delayLongPress={380}
//         style={[
//           styles.messageBubble,
//           emoji && styles.emojiBubble,
//           {
//             backgroundColor: own ? colors.primary : colors.surface,
//             borderColor: own ? colors.primary : colors.border,
//           },
//         ]}
//       >
//         {reply ? (
//           <View
//             style={[
//               styles.replyPreview,
//               {
//                 borderLeftColor: own ? "rgba(255,255,255,.75)" : colors.primary,
//               },
//             ]}
//           >
//             <Text
//               style={[
//                 styles.replyName,
//                 { color: own ? "#fff" : colors.primary },
//               ]}
//               numberOfLines={1}
//             >
//               {reply.senderName}
//             </Text>
//             <Text
//               style={[
//                 styles.replyBody,
//                 { color: own ? "rgba(255,255,255,.78)" : colors.textSecondary },
//               ]}
//               numberOfLines={1}
//             >
//               {reply.body}
//             </Text>
//           </View>
//         ) : null}

//         {item.meta.deleted ? (
//           <Text
//             style={[
//               styles.deletedText,
//               { color: own ? "rgba(255,255,255,.75)" : colors.textSecondary },
//             ]}
//           >
//             This message was deleted
//           </Text>
//         ) : item.message_type === "image" && mediaUrl ? (
//           <Pressable onPress={() => onImage(item, mediaUrl)}>
//             <Image
//               source={{ uri: mediaUrl }}
//               style={styles.imageMessage}
//               resizeMode="cover"
//             />
//             {body ? (
//               <Text
//                 style={[
//                   styles.caption,
//                   { color: own ? "#fff" : colors.textPrimary },
//                 ]}
//               >
//                 {body}
//               </Text>
//             ) : null}
//           </Pressable>
//         ) : item.message_type === "audio" && mediaUrl ? (
//           <AudioBubble uri={mediaUrl} own={own} colors={colors} />
//         ) : item.message_type === "video" && mediaUrl ? (
//           <VideoBubble uri={mediaUrl} own={own} colors={colors} />
//         ) : activity?.kind === "location" ? (
//           <Pressable
//             onPress={() =>
//               activity.payload?.url && Linking.openURL(activity.payload.url)
//             }
//             style={styles.locationCard}
//           >
//             <Ionicons
//               name="location"
//               size={24}
//               color={own ? "#fff" : colors.primary}
//             />
//             <View style={{ flex: 1 }}>
//               <Text
//                 style={[
//                   styles.activityTitle,
//                   { color: own ? "#fff" : colors.textPrimary },
//                 ]}
//               >
//                 Shared location
//               </Text>
//               <Text
//                 style={[
//                   styles.activitySub,
//                   {
//                     color: own ? "rgba(255,255,255,.75)" : colors.textSecondary,
//                   },
//                 ]}
//                 numberOfLines={2}
//               >
//                 {activity.payload?.label || "Location"}
//               </Text>
//             </View>
//           </Pressable>
//         ) : activity?.kind === "document" ? (
//           <Pressable
//             onPress={() => mediaUrl && Linking.openURL(mediaUrl)}
//             style={styles.locationCard}
//           >
//             <Ionicons
//               name="document-text-outline"
//               size={24}
//               color={own ? "#fff" : colors.primary}
//             />
//             <View style={{ flex: 1 }}>
//               <Text
//                 style={[
//                   styles.activityTitle,
//                   { color: own ? "#fff" : colors.textPrimary },
//                 ]}
//               >
//                 Document
//               </Text>
//               <Text
//                 style={[
//                   styles.activitySub,
//                   {
//                     color: own ? "rgba(255,255,255,.75)" : colors.textSecondary,
//                   },
//                 ]}
//                 numberOfLines={2}
//               >
//                 {activity.payload?.name || "File"}
//               </Text>
//             </View>
//           </Pressable>
//         ) : activity?.kind === "event" ? (
//           <View style={styles.eventCard}>
//             <Ionicons
//               name="calendar-outline"
//               size={24}
//               color={own ? "#fff" : colors.primary}
//             />
//             <View style={{ flex: 1 }}>
//               <Text
//                 style={[
//                   styles.activityTitle,
//                   { color: own ? "#fff" : colors.textPrimary },
//                 ]}
//               >
//                 {activity.payload?.title || "Event"}
//               </Text>
//               <Text
//                 style={[
//                   styles.activitySub,
//                   {
//                     color: own ? "rgba(255,255,255,.75)" : colors.textSecondary,
//                   },
//                 ]}
//               >
//                 {activity.payload?.when || "Scheduled event"}
//               </Text>
//             </View>
//           </View>
//         ) : activity?.kind === "call" ? (
//           <View style={styles.locationCard}>
//             <Ionicons
//               name={
//                 activity.payload?.type === "video"
//                   ? "videocam-outline"
//                   : "call-outline"
//               }
//               size={24}
//               color={own ? "#fff" : colors.primary}
//             />
//             <View style={{ flex: 1 }}>
//               <Text
//                 style={[
//                   styles.activityTitle,
//                   { color: own ? "#fff" : colors.textPrimary },
//                 ]}
//               >
//                 {activity.payload?.label || "Call"}
//               </Text>
//               <Text
//                 style={[
//                   styles.activitySub,
//                   {
//                     color: own ? "rgba(255,255,255,.75)" : colors.textSecondary,
//                   },
//                 ]}
//               >
//                 {activity.payload?.status || "Call activity"}
//               </Text>
//             </View>
//           </View>
//         ) : emoji ? (
//           <Text style={styles.emojiMessage}>{body}</Text>
//         ) : (
//           <Text
//             style={[
//               styles.bodyText,
//               { color: own ? "#fff" : colors.textPrimary },
//             ]}
//           >
//             {body}
//           </Text>
//         )}

//         {!item.meta.deleted && item.meta.editedAt ? (
//           <Text
//             style={[
//               styles.editedText,
//               { color: own ? "rgba(255,255,255,.65)" : colors.textSecondary },
//             ]}
//           >
//             edited
//           </Text>
//         ) : null}

//         <View style={styles.messageFooter}>
//           <Text
//             style={[
//               styles.messageTime,
//               { color: own ? "rgba(255,255,255,.72)" : colors.textSecondary },
//             ]}
//           >
//             {formatTime(item.created_at)}
//           </Text>
//           {own ? (
//             <Ionicons
//               name={item.read_at ? "checkmark-done" : "checkmark"}
//               size={14}
//               color={
//                 item.read_at
//                   ? "#8EE8FF"
//                   : own
//                     ? "rgba(255,255,255,.72)"
//                     : colors.textSecondary
//               }
//             />
//           ) : null}
//         </View>

//         {reactionPills.length ? (
//           <View style={styles.reactionSummary}>
//             {reactionPills.map(([emojiValue, users]) => (
//               <View
//                 key={emojiValue}
//                 style={[
//                   styles.reactionPill,
//                   {
//                     backgroundColor: own
//                       ? "rgba(255,255,255,.16)"
//                       : colors.background,
//                     borderColor: own ? "rgba(255,255,255,.25)" : colors.border,
//                   },
//                 ]}
//               >
//                 <Text style={styles.reactionEmoji}>{emojiValue}</Text>
//                 <Text
//                   style={[
//                     styles.reactionCount,
//                     { color: own ? "#fff" : colors.textSecondary },
//                   ]}
//                 >
//                   {users.length}
//                 </Text>
//               </View>
//             ))}
//           </View>
//         ) : null}
//       </Pressable>
//     </View>
//   );
// });

// export default function PrivateChatScreen() {
//   const scheme = useColorScheme();
//   const colors: ThemeColors =
//     scheme === "dark" ? themes.electricAzure.dark : themes.electricAzure.light;
//   const insets = useSafeAreaInsets();
//   const { width: screenWidth } = useWindowDimensions();
//   const { id } = useLocalSearchParams<{ id: string }>();
//   const chatId = Array.isArray(id) ? id[0] : id;

//   const [chat, setChat] = useState<Chat | null>(null);
//   const [otherPerson, setOtherPerson] = useState<Profile | null>(null);
//   const [currentUserId, setCurrentUserId] = useState<string | null>(null);
//   const [currentProfile, setCurrentProfile] = useState<Profile | null>(null);
//   const [messages, setMessages] = useState<Message[]>([]);
//   const [loading, setLoading] = useState(true);
//   const [messageText, setMessageText] = useState("");
//   const [sending, setSending] = useState(false);
//   const [recording, setRecording] = useState(false);
//   const [recordingSeconds, setRecordingSeconds] = useState(0);
//   const recordingStartedAt = useRef<number | null>(null);
//   const [cameraVisible, setCameraVisible] = useState(false);
//   const [cameraMode, setCameraMode] = useState<"photo" | "video">("photo");
//   const [cameraFacing, setCameraFacing] = useState<"front" | "back">("back");
//   const [videoRecording, setVideoRecording] = useState(false);
//   const [selectedMessage, setSelectedMessage] = useState<Message | null>(null);
//   const [reactionMessage, setReactionMessage] = useState<Message | null>(null);
//   const [editingMessage, setEditingMessage] = useState<Message | null>(null);
//   const [replyingTo, setReplyingTo] = useState<Message | null>(null);
//   const [imagePreview, setImagePreview] = useState<string | null>(null);
//   const [reactionVisible, setReactionVisible] = useState(false);
//   const [searchVisible, setSearchVisible] = useState(false);
//   const [searchText, setSearchText] = useState("");
//   const [searchIndex, setSearchIndex] = useState(0);
//   const [menuVisible, setMenuVisible] = useState(false);
//   const [attachmentVisible, setAttachmentVisible] = useState(false);
//   const [eventVisible, setEventVisible] = useState(false);
//   const [eventTitle, setEventTitle] = useState("");
//   const [eventWhen, setEventWhen] = useState("");
//   const [emojiVisible, setEmojiVisible] = useState(false);
//   const [editMessageValue, setEditMessageValue] = useState("");
//   const [editVisible, setEditVisible] = useState(false);
//   const [incomingCall, setIncomingCall] = useState<{
//     id: string;
//     requesterId: string;
//     callType: "voice" | "video" | "phone";
//   } | null>(null);
//   const [floatingDate, setFloatingDate] = useState("");
//   const [showJump, setShowJump] = useState(false);
//   const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
//   const [profileModalVisible, setProfileModalVisible] = useState(false);
//   const [blockedByMe, setBlockedByMe] = useState(false);
//   const [blockedByThem, setBlockedByThem] = useState(false);
//   const [themeVisible, setThemeVisible] = useState(false);
//   const [chatAccent, setChatAccent] = useState<string | null>(null);

//   const listRef = useRef<FlatList<ListItem> | null>(null);
//   const cameraRef = useRef<CameraView | null>(null);
//   const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
//   const [cameraPermission, requestCameraPermission] = useCameraPermissions();
//   const [microphonePermission, requestMicrophonePermission] =
//     useMicrophonePermissions();

//   const currentUserRef = useRef<string | null>(null);
//   const messageMapRef = useRef(new Map<string, Message>());
//   const channelRef = useRef<any>(null);

//   const handleBack = useCallback(() => {
//     router.replace("/(app)/(tabs)/messages");
//   }, []);

//   useFocusEffect(
//     useCallback(() => {
//       const sub = BackHandler.addEventListener("hardwareBackPress", () => {
//         handleBack();
//         return true;
//       });
//       return () => sub.remove();
//     }, [handleBack]),
//   );

//   const mergeMessages = useCallback((incoming: Message[]) => {
//     setMessages((current) => {
//       const map = new Map(current.map((item) => [item.id, item]));
//       for (const item of incoming) map.set(item.id, item);
//       const next = [...map.values()]
//         .sort(
//           (a, b) =>
//             new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
//         )
//         .slice(-MAX_MESSAGES);
//       messageMapRef.current = new Map(next.map((item) => [item.id, item]));
//       return next;
//     });
//   }, []);

//   const hydrateMedia = useCallback(async (items: Message[]) => {
//     const mediaItems = items.filter(
//       (item) =>
//         (item.message_type === "image" ||
//           item.message_type === "audio" ||
//           item.message_type === "video" ||
//           item.meta.kind === "document") &&
//         item.media_url,
//     );
//     if (!mediaItems.length) return;
//     const resolved: Record<string, string> = {};
//     await Promise.all(
//       mediaItems.map(async (item) => {
//         const url = await signMedia(item.media_url);
//         if (url) resolved[item.id] = url;
//       }),
//     );
//     if (Object.keys(resolved).length)
//       setMediaUrls((current) => ({ ...current, ...resolved }));
//   }, []);

//   const loadChat = useCallback(
//     async (background = false) => {
//       if (!chatId) return;
//       const cached = cache.get(chatId);
//       if (cached && !loading) {
//         setChat(cached.chat);
//         setOtherPerson(cached.otherPerson);
//         setMessages(cached.messages);
//       } else if (cached) {
//         setChat(cached.chat);
//         setOtherPerson(cached.otherPerson);
//         setMessages(cached.messages);
//         setLoading(false);
//       } else if (!background) {
//         setLoading(true);
//       }

//       try {
//         const { data: auth, error: authError } = await supabase.auth.getUser();
//         if (authError) throw authError;
//         if (!auth.user) throw new Error("No authenticated user.");
//         currentUserRef.current = auth.user.id;
//         setCurrentUserId(auth.user.id);

//         const [
//           { data: chatData, error: chatError },
//           { data: memberRows, error: memberError },
//           { data: profileRows, error: profileError },
//           { data: messageRows, error: messageError },
//         ] = await Promise.all([
//           supabase
//             .from("private_chats")
//             .select("id, chat_type, name, image_url, created_by, created_at")
//             .eq("id", chatId)
//             .single(),
//           supabase
//             .from("private_chat_members")
//             .select("user_id")
//             .eq("chat_id", chatId),
//           supabase
//             .from("private_chat_members")
//             .select("user_id, profiles(*)")
//             .eq("chat_id", chatId),
//           supabase
//             .from("private_messages")
//             .select(
//               "id, chat_id, sender_id, message_type, message_body, media_url, created_at, read_at",
//             )
//             .eq("chat_id", chatId)
//             .order("created_at", { ascending: true })
//             .limit(MAX_MESSAGES),
//         ]);

//         if (chatError) throw chatError;
//         if (memberError) throw memberError;
//         if (messageError) throw messageError;

//         const chatValue = chatData as Chat;
//         let memberProfiles: Profile[] = [];
//         if (!profileError && Array.isArray(profileRows)) {
//           memberProfiles = profileRows
//             .map((row: any) => row.profiles)
//             .filter(Boolean) as Profile[];
//         }
//         const otherId =
//           (memberRows ?? []).find((row: any) => row.user_id !== auth.user.id)
//             ?.user_id ?? null;
//         const other =
//           memberProfiles.find((profile) => profile.id === otherId) ?? null;
//         const me =
//           memberProfiles.find((profile) => profile.id === auth.user.id) ?? null;

//         if (otherId) {
//           try {
//             const { data: blockRows } = await supabase
//               .from("private_user_blocks")
//               .select("blocker_id, blocked_id")
//               .or(
//                 `blocker_id.eq.${auth.user.id},blocked_id.eq.${auth.user.id}`,
//               );
//             const row = (blockRows ?? []).find(
//               (candidate: any) =>
//                 (candidate.blocker_id === auth.user.id &&
//                   candidate.blocked_id === otherId) ||
//                 (candidate.blocker_id === otherId &&
//                   candidate.blocked_id === auth.user.id),
//             );
//             setBlockedByMe(Boolean(row && row.blocker_id === auth.user.id));
//             setBlockedByThem(Boolean(row && row.blocker_id === otherId));
//           } catch {
//             setBlockedByMe(false);
//             setBlockedByThem(false);
//           }
//         }

//         const normalized = (messageRows ?? []).map((row: any) => {
//           const sender =
//             memberProfiles.find((profile) => profile.id === row.sender_id) ??
//             null;
//           return normalizeMessage(row, sender);
//         });

//         const visibleCache = {
//           chat: chatValue,
//           otherPerson: other,
//           messages: normalized,
//           savedAt: Date.now(),
//         };
//         cache.set(chatId, visibleCache);
//         while (cache.size > CACHE_LIMIT)
//           cache.delete(cache.keys().next().value as string);

//         setChat(chatValue);
//         setOtherPerson(other);
//         setCurrentProfile(me);
//         setMessages(normalized);
//         messageMapRef.current = new Map(
//           normalized.map((item) => [item.id, item]),
//         );
//         await hydrateMedia(normalized);

//         const unreadIds = normalized
//           .filter((item) => item.sender_id !== auth.user.id && !item.read_at)
//           .map((item) => item.id);
//         if (unreadIds.length) {
//           await supabase
//             .from("private_messages")
//             .update({ read_at: new Date().toISOString() })
//             .in("id", unreadIds);
//           const next = normalized.map((item) =>
//             unreadIds.includes(item.id)
//               ? { ...item, read_at: new Date().toISOString() }
//               : item,
//           );
//           setMessages(next);
//           messageMapRef.current = new Map(next.map((item) => [item.id, item]));
//         }
//       } catch (error: any) {
//         console.error("[1Go] Private chat load failed:", error);
//         if (!cached)
//           Alert.alert(
//             "Unable to open chat",
//             "This conversation could not be loaded.",
//             [{ text: "Back to Messages", onPress: handleBack }],
//           );
//       } finally {
//         if (!cached || !background) setLoading(false);
//       }
//     },
//     [chatId, handleBack, hydrateMedia, loading],
//   );

//   useEffect(() => {
//     if (!chatId) return;
//     void loadChat(false);
//     const timer = setTimeout(() => void loadChat(true), 300);
//     return () => clearTimeout(timer);
//   }, [chatId]);

//   useEffect(() => {
//     if (!chatId) return;
//     channelRef.current?.unsubscribe?.();
//     const channel = supabase
//       .channel(`private-chat-${chatId}`)
//       .on(
//         "postgres_changes",
//         {
//           event: "INSERT",
//           schema: "public",
//           table: "private_messages",
//           filter: `chat_id=eq.${chatId}`,
//         },
//         async (payload) => {
//           const row: any = payload.new;
//           const profile =
//             row.sender_id === currentUserRef.current
//               ? currentProfile
//               : otherPerson;
//           let item = normalizeMessage(row, profile);
//           setMessages((current) => {
//             const existing = current.find((message) => message.id === item.id);
//             if (existing) return current;
//             const optimisticIndex = current.findIndex(
//               (message) =>
//                 message.optimistic &&
//                 message.sender_id === row.sender_id &&
//                 message.message_type === row.message_type &&
//                 message.rawBody === row.message_body,
//             );
//             if (optimisticIndex >= 0) {
//               const next = [...current];
//               next[optimisticIndex] = item;
//               return next;
//             }
//             const next = [...current, item]
//               .sort(
//                 (a, b) =>
//                   new Date(a.created_at).getTime() -
//                   new Date(b.created_at).getTime(),
//               )
//               .slice(-MAX_MESSAGES);
//             messageMapRef.current = new Map(
//               next.map((message) => [message.id, message]),
//             );
//             return next;
//           });
//           await hydrateMedia([item]);
//           if (row.sender_id !== currentUserRef.current) {
//             const readAt = new Date().toISOString();
//             await supabase
//               .from("private_messages")
//               .update({ read_at: readAt })
//               .eq("id", row.id);
//           }
//           requestAnimationFrame(() =>
//             listRef.current?.scrollToEnd({ animated: true }),
//           );
//         },
//       )
//       .on(
//         "postgres_changes",
//         {
//           event: "UPDATE",
//           schema: "public",
//           table: "private_messages",
//           filter: `chat_id=eq.${chatId}`,
//         },
//         (payload) => {
//           const item = normalizeMessage(
//             payload.new,
//             payload.new.sender_id === currentUserRef.current
//               ? currentProfile
//               : otherPerson,
//           );
//           setMessages((current) => {
//             const next = current.map((message) =>
//               message.id === item.id ? item : message,
//             );
//             messageMapRef.current = new Map(
//               next.map((message) => [message.id, message]),
//             );
//             return next;
//           });
//           if (item.meta.deleted)
//             setMediaUrls((current) => {
//               const copy = { ...current };
//               delete copy[item.id];
//               return copy;
//             });
//         },
//       )
//       .subscribe();
//     channelRef.current = channel;
//     return () => {
//       supabase.removeChannel(channel);
//       channelRef.current = null;
//     };
//   }, [chatId, currentProfile, hydrateMedia, otherPerson]);

//   useEffect(() => {
//     if (!chatId) return;
//     const channel = supabase
//       .channel(`private-call-${chatId}`)
//       .on(
//         "postgres_changes",
//         {
//           event: "INSERT",
//           schema: "public",
//           table: "private_call_requests",
//           filter: `chat_id=eq.${chatId}`,
//         },
//         (payload) => {
//           const row: any = payload.new;
//           if (
//             row.requester_id &&
//             row.requester_id !== currentUserRef.current &&
//             row.status === "pending"
//           ) {
//             setIncomingCall({
//               id: row.id,
//               requesterId: row.requester_id,
//               callType: row.call_type,
//             });
//           }
//         },
//       )
//       .on(
//         "postgres_changes",
//         {
//           event: "UPDATE",
//           schema: "public",
//           table: "private_call_requests",
//           filter: `chat_id=eq.${chatId}`,
//         },
//         (payload) => {
//           const row: any = payload.new;
//           if (
//             row.requester_id === currentUserRef.current &&
//             row.status === "accepted"
//           ) {
//             Alert.alert(
//               "Call accepted",
//               "The other person accepted the call request.",
//             );
//           }
//           if (
//             row.requester_id === currentUserRef.current &&
//             row.status === "declined"
//           ) {
//             Alert.alert(
//               "Call declined",
//               "The other person declined the call request.",
//             );
//           }
//           if (row.id === incomingCall?.id && row.status !== "pending")
//             setIncomingCall(null);
//         },
//       )
//       .subscribe();
//     return () => {
//       supabase.removeChannel(channel);
//     };
//   }, [chatId, incomingCall?.id]);

//   const respondToCall = useCallback(
//     async (requestId: string, status: "accepted" | "declined") => {
//       try {
//         await supabase
//           .from("private_call_requests")
//           .update({
//             status,
//             responder_id: currentUserId,
//             responded_at: new Date().toISOString(),
//           })
//           .eq("id", requestId);
//         const label = status === "accepted" ? "Call accepted" : "Call declined";
//         if (chatId && currentUserId) {
//           const storedBody = encodeBody(label, {
//             kind: "call",
//             payload: {
//               status,
//               label,
//               type: incomingCall?.callType || "voice",
//             },
//           });
//           const { data, error } = await supabase
//             .from("private_messages")
//             .insert({
//               chat_id: chatId,
//               sender_id: currentUserId,
//               message_type: "text",
//               message_body: storedBody,
//               media_url: null,
//             })
//             .select(
//               "id, chat_id, sender_id, message_type, message_body, media_url, created_at, read_at",
//             )
//             .single();
//           if (error) throw error;
//           const item = normalizeMessage(data, currentProfile);
//           setMessages((current) => {
//             const next = [
//               ...current.filter((message) => !message.optimistic),
//               item,
//             ];
//             messageMapRef.current = new Map(
//               next.map((message) => [message.id, message]),
//             );
//             return next;
//           });
//         }
//       } catch (error: any) {
//         Alert.alert(
//           "Call request",
//           error?.message || "Could not update the call request.",
//         );
//       } finally {
//         setIncomingCall(null);
//       }
//     },
//     [chatId, currentProfile, currentUserId, incomingCall?.callType],
//   );

//   useEffect(() => {
//     if (!recording) {
//       setRecordingSeconds(0);
//       return;
//     }
//     const timer = setInterval(() => {
//       if (recordingStartedAt.current)
//         setRecordingSeconds(
//           Math.floor((Date.now() - recordingStartedAt.current) / 1000),
//         );
//     }, 500);
//     return () => clearInterval(timer);
//   }, [recording]);

//   const listItems = useMemo<ListItem[]>(() => {
//     const result: ListItem[] = [];
//     let lastKey = "";
//     for (const message of messages) {
//       const key = dateKey(message.created_at);
//       if (key !== lastKey) {
//         result.push({
//           kind: "date",
//           id: `date-${key}`,
//           label: dateLabel(message.created_at),
//         });
//         lastKey = key;
//       }
//       result.push({ kind: "message", id: message.id, message });
//     }
//     return result;
//   }, [messages]);

//   const searchMatches = useMemo(() => {
//     const query = searchText.trim().toLowerCase();
//     if (!query) return [];
//     return messages.filter((message) =>
//       displayBody(message).toLowerCase().includes(query),
//     );
//   }, [messages, searchText]);

//   const scrollToMessage = useCallback(
//     (messageId: string) => {
//       const index = listItems.findIndex(
//         (item) => item.kind === "message" && item.id === messageId,
//       );
//       if (index >= 0)
//         listRef.current?.scrollToIndex({
//           index,
//           animated: true,
//           viewPosition: 0.45,
//         });
//     },
//     [listItems],
//   );

//   useEffect(() => {
//     if (!searchMatches.length) return;
//     const index = Math.min(searchIndex, searchMatches.length - 1);
//     scrollToMessage(searchMatches[index].id);
//   }, [searchIndex, searchMatches, scrollToMessage]);

//   const refreshCache = useCallback(
//     (nextMessages: Message[]) => {
//       if (!chatId) return;
//       const cached = cache.get(chatId);
//       if (cached)
//         cache.set(chatId, {
//           ...cached,
//           messages: nextMessages,
//           savedAt: Date.now(),
//         });
//     },
//     [chatId],
//   );

//   const persistMessage = useCallback(
//     async (params: {
//       type: string;
//       body: string | null;
//       mediaUrl?: string | null;
//       meta?: PrivateMeta;
//     }) => {
//       if (!chatId || !currentUserId) throw new Error("Chat is not ready.");
//       const storedBody = encodeBody(params.body || "", params.meta || {});
//       const { data, error } = await supabase
//         .from("private_messages")
//         .insert({
//           chat_id: chatId,
//           sender_id: currentUserId,
//           message_type: params.type,
//           message_body: storedBody,
//           media_url: params.mediaUrl ?? null,
//         })
//         .select(
//           "id, chat_id, sender_id, message_type, message_body, media_url, created_at, read_at",
//         )
//         .single();
//       if (error) throw error;
//       const item = normalizeMessage(data, currentProfile);
//       setMessages((current) => {
//         const exists = current.some((message) => message.id === item.id);
//         const next = exists
//           ? current
//           : [...current.filter((message) => !message.optimistic), item]
//               .sort(
//                 (a, b) =>
//                   new Date(a.created_at).getTime() -
//                   new Date(b.created_at).getTime(),
//               )
//               .slice(-MAX_MESSAGES);
//         messageMapRef.current = new Map(
//           next.map((message) => [message.id, message]),
//         );
//         refreshCache(next);
//         return next;
//       });
//       return item;
//     },
//     [chatId, currentProfile, currentUserId, refreshCache],
//   );

//   const sendText = useCallback(async () => {
//     const body = messageText.trim();
//     if (!body || !chatId || !currentUserId || sending) return;
//     setSending(true);
//     setMessageText("");
//     const replySnapshot = replyingTo
//       ? {
//           id: replyingTo.id,
//           senderName: profileName(replyingTo.sender),
//           body: displayBody(replyingTo),
//           type: replyingTo.message_type,
//         }
//       : null;
//     const optimistic = {
//       ...makeOptimisticMessage({
//         chatId,
//         senderId: currentUserId,
//         type: "text",
//         body,
//         sender: currentProfile,
//         replyTo: replySnapshot,
//       }),
//       optimistic: true,
//     };
//     setMessages((current) => [...current, optimistic]);
//     setReplyingTo(null);
//     requestAnimationFrame(() =>
//       listRef.current?.scrollToEnd({ animated: true }),
//     );
//     try {
//       await persistMessage({
//         type: "text",
//         body,
//         meta: replySnapshot
//           ? { replyToId: replySnapshot.id, replyToSnapshot: replySnapshot }
//           : {},
//       });
//     } catch (error) {
//       console.error("[1Go] Send text failed:", error);
//       setMessages((current) =>
//         current.filter((message) => message.id !== optimistic.id),
//       );
//       setMessageText(body);
//       Alert.alert("Message not sent", "Please try again.");
//     } finally {
//       setSending(false);
//     }
//   }, [
//     chatId,
//     currentProfile,
//     currentUserId,
//     messageText,
//     persistMessage,
//     replyingTo,
//     sending,
//   ]);

//   const startRecording = useCallback(async () => {
//     try {
//       const permission = await AudioModule.requestRecordingPermissionsAsync();
//       if (!permission.granted) {
//         Alert.alert(
//           "Microphone permission",
//           "Microphone access is required to record a voice message.",
//         );
//         return;
//       }
//       await setAudioModeAsync({
//         playsInSilentMode: true,
//         allowsRecording: true,
//       });
//       await audioRecorder.prepareToRecordAsync();
//       audioRecorder.record();
//       recordingStartedAt.current = Date.now();
//       setRecording(true);
//       setRecordingSeconds(0);
//     } catch (error) {
//       console.error("[1Go] Start recording failed:", error);
//       Alert.alert(
//         "Recording unavailable",
//         "The microphone could not be started.",
//       );
//     }
//   }, [audioRecorder]);

//   const stopRecording = useCallback(
//     async (cancel = false) => {
//       if (!recording) return;
//       try {
//         await audioRecorder.stop();
//         const uri = audioRecorder.uri;
//         const duration = Math.max(
//           1,
//           recordingStartedAt.current
//             ? Math.floor((Date.now() - recordingStartedAt.current) / 1000)
//             : recordingSeconds,
//         );
//         recordingStartedAt.current = null;
//         setRecording(false);
//         setRecordingSeconds(0);
//         if (cancel || !uri) return;
//         const ext = uri.toLowerCase().includes("m4a") ? "m4a" : "caf";
//         const path = `private/${chatId}/audio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
//         const stored = await uploadBinary(uri, path, "audio/m4a");
//         const replySnapshot = replyingTo
//           ? {
//               id: replyingTo.id,
//               senderName: profileName(replyingTo.sender),
//               body: displayBody(replyingTo),
//               type: replyingTo.message_type,
//             }
//           : null;
//         await persistMessage({
//           type: "audio",
//           body: null,
//           mediaUrl: stored,
//           meta: {
//             replyToId: replySnapshot?.id ?? null,
//             replyToSnapshot: replySnapshot,
//           },
//         });
//         setReplyingTo(null);
//         requestAnimationFrame(() =>
//           listRef.current?.scrollToEnd({ animated: true }),
//         );
//       } catch (error: any) {
//         console.error("[1Go] Send audio failed:", error);
//         Alert.alert(
//           "Voice message failed",
//           error?.message || "Please try again.",
//         );
//       }
//     },
//     [
//       audioRecorder,
//       chatId,
//       persistMessage,
//       recording,
//       recordingSeconds,
//       replyingTo,
//     ],
//   );

//   const sendImageAsset = useCallback(
//     async (asset: MediaAsset) => {
//       try {
//         setSending(true);
//         const ext = (asset.mimeType || "image/jpeg").split("/")[1] || "jpg";
//         const path = `private/${chatId}/image-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
//         const stored = await uploadBinary(
//           asset.uri,
//           path,
//           asset.mimeType || "image/jpeg",
//         );
//         const replySnapshot = replyingTo
//           ? {
//               id: replyingTo.id,
//               senderName: profileName(replyingTo.sender),
//               body: displayBody(replyingTo),
//               type: replyingTo.message_type,
//             }
//           : null;
//         await persistMessage({
//           type: "image",
//           body: "",
//           mediaUrl: stored,
//           meta: {
//             replyToId: replySnapshot?.id ?? null,
//             replyToSnapshot: replySnapshot,
//           },
//         });
//         setReplyingTo(null);
//         requestAnimationFrame(() =>
//           listRef.current?.scrollToEnd({ animated: true }),
//         );
//       } catch (error: any) {
//         console.error("[1Go] Send image failed:", error);
//         Alert.alert("Image not sent", error?.message || "Please try again.");
//       } finally {
//         setSending(false);
//       }
//     },
//     [chatId, persistMessage, replyingTo],
//   );

//   const pickPhoto = useCallback(async () => {
//     setAttachmentVisible(false);
//     const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
//     if (!permission.granted) {
//       Alert.alert(
//         "Photos permission",
//         "Photo library access is required to choose an image.",
//       );
//       return;
//     }
//     const result = await ImagePicker.launchImageLibraryAsync({
//       mediaTypes: ["images"] as any,
//       quality: 0.92,
//       allowsEditing: false,
//       selectionLimit: 1,
//     });
//     if (result.canceled || !result.assets?.[0]) return;
//     const asset = result.assets[0];
//     await sendImageAsset({
//       uri: asset.uri,
//       mimeType: asset.mimeType,
//       width: asset.width,
//       height: asset.height,
//       name: "photo",
//     });
//   }, []);

//   const openCamera = useCallback(
//     async (mode: "photo" | "video") => {
//       setAttachmentVisible(false);
//       setCameraMode(mode);
//       const camera = cameraPermission?.granted
//         ? cameraPermission
//         : await requestCameraPermission();
//       if (!camera?.granted) {
//         Alert.alert("Camera permission", "Camera access is required.");
//         return;
//       }
//       if (mode === "video") {
//         const mic = microphonePermission?.granted
//           ? microphonePermission
//           : await requestMicrophonePermission();
//         if (!mic?.granted) {
//           Alert.alert(
//             "Microphone permission",
//             "Microphone access is required to record video.",
//           );
//           return;
//         }
//       }
//       setCameraVisible(true);
//     },
//     [
//       cameraPermission,
//       microphonePermission,
//       requestCameraPermission,
//       requestMicrophonePermission,
//     ],
//   );

//   const takePhoto = useCallback(async () => {
//     try {
//       if (!cameraRef.current) return;
//       const photo = await cameraRef.current.takePictureAsync({ quality: 0.92 });
//       if (!photo?.uri) return;
//       setCameraVisible(false);
//       await sendImageAsset({
//         uri: photo.uri,
//         mimeType: "image/jpeg",
//         width: photo.width,
//         height: photo.height,
//         name: "camera-photo.jpg",
//       });
//     } catch (error: any) {
//       Alert.alert("Photo failed", error?.message || "Please try again.");
//     }
//   }, [sendImageAsset]);

//   const toggleVideo = useCallback(async () => {
//     if (!cameraRef.current) return;
//     if (videoRecording) {
//       cameraRef.current.stopRecording();
//       setVideoRecording(false);
//       return;
//     }
//     try {
//       setCameraMode("video");
//       setVideoRecording(true);
//       const result = await cameraRef.current.recordAsync({ maxDuration: 60 });
//       setVideoRecording(false);
//       if (!result?.uri) return;
//       setCameraVisible(false);
//       setSending(true);
//       const path = `private/${chatId}/video-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`;
//       const stored = await uploadBinary(result.uri, path, "video/mp4");
//       const replySnapshot = replyingTo
//         ? {
//             id: replyingTo.id,
//             senderName: profileName(replyingTo.sender),
//             body: displayBody(replyingTo),
//             type: replyingTo.message_type,
//           }
//         : null;
//       await persistMessage({
//         type: "video",
//         body: "",
//         mediaUrl: stored,
//         meta: {
//           replyToId: replySnapshot?.id ?? null,
//           replyToSnapshot: replySnapshot,
//         },
//       });
//       setReplyingTo(null);
//       requestAnimationFrame(() =>
//         listRef.current?.scrollToEnd({ animated: true }),
//       );
//     } catch (error: any) {
//       setVideoRecording(false);
//       Alert.alert("Video failed", error?.message || "Please try again.");
//     } finally {
//       setSending(false);
//     }
//   }, [chatId, persistMessage, replyingTo, videoRecording]);

//   const pickDocument = useCallback(async () => {
//     setAttachmentVisible(false);
//     const result = await DocumentPicker.getDocumentAsync({
//       copyToCacheDirectory: true,
//       multiple: false,
//     });
//     if (result.canceled || !result.assets?.[0]) return;
//     const file = result.assets[0];
//     try {
//       setSending(true);
//       const mime = file.mimeType || "application/octet-stream";
//       const safeName = (file.name || `file-${Date.now()}`).replace(
//         /[^a-zA-Z0-9._-]/g,
//         "_",
//       );
//       const path = `private/${chatId}/files/${Date.now()}-${safeName}`;
//       const stored = await uploadBinary(file.uri, path, mime);
//       const signed = await signMedia(stored);
//       const replySnapshot = replyingTo
//         ? {
//             id: replyingTo.id,
//             senderName: profileName(replyingTo.sender),
//             body: displayBody(replyingTo),
//             type: replyingTo.message_type,
//           }
//         : null;
//       await persistMessage({
//         type: "text",
//         body: file.name || "Document",
//         mediaUrl: stored,
//         meta: {
//           kind: "document",
//           payload: {
//             name: file.name || "Document",
//             mimeType: mime,
//             size: file.size ?? null,
//             url: signed,
//           },
//           replyToId: replySnapshot?.id ?? null,
//           replyToSnapshot: replySnapshot,
//         },
//       });
//       setReplyingTo(null);
//     } catch (error: any) {
//       Alert.alert("Document not sent", error?.message || "Please try again.");
//     } finally {
//       setSending(false);
//     }
//   }, [chatId, persistMessage, replyingTo]);

//   const sendLocation = useCallback(async () => {
//     setAttachmentVisible(false);
//     try {
//       const permission = await Location.requestForegroundPermissionsAsync();
//       if (permission.status !== "granted") {
//         Alert.alert(
//           "Location permission",
//           "Location access is required to share your location.",
//         );
//         return;
//       }
//       const position = await Location.getCurrentPositionAsync({
//         accuracy: Location.Accuracy.Balanced,
//       });
//       const { latitude, longitude } = position.coords;
//       const url = `https://maps.google.com/?q=${latitude},${longitude}`;
//       await persistMessage({
//         type: "text",
//         body: "Shared location",
//         meta: {
//           kind: "location",
//           payload: { latitude, longitude, url, label: "Current location" },
//         },
//       });
//       requestAnimationFrame(() =>
//         listRef.current?.scrollToEnd({ animated: true }),
//       );
//     } catch (error: any) {
//       Alert.alert("Location not sent", error?.message || "Please try again.");
//     }
//   }, [persistMessage]);

//   const sendEvent = useCallback(async () => {
//     if (!eventTitle.trim()) return;
//     try {
//       await persistMessage({
//         type: "text",
//         body: eventTitle.trim(),
//         meta: {
//           kind: "event",
//           payload: {
//             title: eventTitle.trim(),
//             when: eventWhen.trim() || "Time not specified",
//           },
//         },
//       });
//       setEventTitle("");
//       setEventWhen("");
//       setEventVisible(false);
//       requestAnimationFrame(() =>
//         listRef.current?.scrollToEnd({ animated: true }),
//       );
//     } catch (error: any) {
//       Alert.alert("Event not sent", error?.message || "Please try again.");
//     }
//   }, [eventTitle, eventWhen, persistMessage]);

//   const blockUser = useCallback(async () => {
//     setMenuVisible(false);
//     if (!currentUserId || !otherPerson?.id) return;
//     try {
//       const { error } = await supabase
//         .from("private_user_blocks")
//         .insert({ blocker_id: currentUserId, blocked_id: otherPerson.id });
//       if (error) throw error;
//       setBlockedByMe(true);
//       Alert.alert(
//         "User blocked",
//         "You will no longer be able to send messages in this conversation until you unblock them.",
//       );
//     } catch (error: any) {
//       Alert.alert(
//         "Block failed",
//         error?.message || "Apply the private-chat database migration first.",
//       );
//     }
//   }, [currentUserId, otherPerson?.id]);

//   const reportUser = useCallback(async () => {
//     setMenuVisible(false);
//     if (!currentUserId || !otherPerson?.id || !chatId) return;
//     try {
//       const { error } = await supabase.from("private_chat_reports").insert({
//         chat_id: chatId,
//         reporter_id: currentUserId,
//         reported_user_id: otherPerson.id,
//         reason: "Reported from private chat",
//       });
//       if (error) throw error;
//       Alert.alert("Report sent", "Your report has been recorded.");
//     } catch (error: any) {
//       Alert.alert(
//         "Report failed",
//         error?.message || "Apply the private-chat database migration first.",
//       );
//     }
//   }, [chatId, currentUserId, otherPerson?.id]);

//   const sendCallRequest = useCallback(
//     async (type: "voice" | "video" | "phone") => {
//       setMenuVisible(false);
//       if (!chatId || !currentUserId) return;
//       try {
//         const { data, error } = await supabase
//           .from("private_call_requests")
//           .insert({
//             chat_id: chatId,
//             requester_id: currentUserId,
//             call_type: type,
//             status: "pending",
//           })
//           .select("id")
//           .single();
//         if (error) throw error;
//         await persistMessage({
//           type: "text",
//           body: `${type === "video" ? "Video" : type === "phone" ? "Phone" : "Voice"} call`,
//           meta: {
//             kind: "call",
//             payload: {
//               type,
//               status: "Calling…",
//               requestId: data?.id ?? null,
//               label: `${type === "video" ? "Video" : type === "phone" ? "Phone" : "Voice"} call`,
//             },
//           },
//         });
//         Alert.alert(
//           "Call request sent",
//           `${profileName(otherPerson)} will receive your call request.`,
//         );
//       } catch (error: any) {
//         console.error("[1Go] Call request failed:", error);
//         Alert.alert(
//           "Call unavailable",
//           "The call request could not be created. Make sure the private-call database migration has been applied.",
//         );
//       }
//     },
//     [chatId, currentUserId, otherPerson, persistMessage],
//   );

//   const beginEditMessage = useCallback((message: Message) => {
//     setSelectedMessage(null);
//     setEditingMessage(message);
//     setEditMessageValue(displayBody(message));
//     setEditVisible(true);
//   }, []);

//   const saveEditedMessage = useCallback(async () => {
//     const message = editingMessage;
//     const body = editMessageValue.trim();
//     if (!message || !body || message.meta.deleted) return;
//     try {
//       const meta = { ...message.meta, editedAt: new Date().toISOString() };
//       const { data, error } = await supabase
//         .from("private_messages")
//         .update({ message_body: encodeBody(body, meta) })
//         .eq("id", message.id)
//         .eq("sender_id", currentUserId)
//         .select(
//           "id, chat_id, sender_id, message_type, message_body, media_url, created_at, read_at",
//         )
//         .single();
//       if (error) throw error;
//       const updated = normalizeMessage(data, currentProfile);
//       setMessages((current) =>
//         current.map((item) => (item.id === updated.id ? updated : item)),
//       );
//       setEditVisible(false);
//       setEditingMessage(null);
//     } catch (error: any) {
//       Alert.alert("Edit failed", error?.message || "Please try again.");
//     }
//   }, [currentProfile, currentUserId, editMessageValue, editingMessage]);

//   const deleteMessage = useCallback(
//     async (message: Message) => {
//       setSelectedMessage(null);
//       Alert.alert(
//         "Delete message?",
//         "This will replace the message with a deleted notice for this conversation.",
//         [
//           { text: "Cancel", style: "cancel" },
//           {
//             text: "Delete",
//             style: "destructive",
//             onPress: async () => {
//               try {
//                 const meta = {
//                   ...message.meta,
//                   deleted: true,
//                   editedAt: null,
//                   payload: {
//                     ...(message.meta.payload || {}),
//                     deletedAt: new Date().toISOString(),
//                   },
//                 };
//                 const { data, error } = await supabase
//                   .from("private_messages")
//                   .update({
//                     message_body: encodeBody("This message was deleted", meta),
//                     media_url: null,
//                   })
//                   .eq("id", message.id)
//                   .eq("sender_id", currentUserId)
//                   .select(
//                     "id, chat_id, sender_id, message_type, message_body, media_url, created_at, read_at",
//                   )
//                   .single();
//                 if (error) throw error;
//                 const updated = normalizeMessage(data, currentProfile);
//                 setMessages((current) =>
//                   current.map((item) =>
//                     item.id === updated.id ? updated : item,
//                   ),
//                 );
//                 if (mediaUrls[message.id])
//                   setMediaUrls((current) => {
//                     const copy = { ...current };
//                     delete copy[message.id];
//                     return copy;
//                   });
//               } catch (error: any) {
//                 Alert.alert(
//                   "Delete failed",
//                   error?.message || "Please try again.",
//                 );
//               }
//             },
//           },
//         ],
//       );
//     },
//     [currentProfile, currentUserId, mediaUrls],
//   );

//   const reactToMessage = useCallback(
//     async (emoji: string) => {
//       const message = reactionMessage;
//       setReactionMessage(null);
//       setReactionVisible(false);
//       if (!message || !currentUserId) return;
//       try {
//         const reactions: Record<string, string[]> = {
//           ...(message.meta.reactions || {}),
//         };
//         const users = new Set(reactions[emoji] || []);
//         if (users.has(currentUserId)) users.delete(currentUserId);
//         else users.add(currentUserId);
//         reactions[emoji] = [...users];
//         if (!reactions[emoji].length) delete reactions[emoji];
//         const meta = { ...message.meta, reactions };
//         const { data, error } = await supabase
//           .from("private_messages")
//           .update({ message_body: encodeBody(message.body || "", meta) })
//           .eq("id", message.id)
//           .select(
//             "id, chat_id, sender_id, message_type, message_body, media_url, created_at, read_at",
//           )
//           .single();
//         if (error) throw error;
//         const updated = normalizeMessage(data, message.sender);
//         setMessages((current) =>
//           current.map((item) => (item.id === updated.id ? updated : item)),
//         );
//       } catch (error: any) {
//         Alert.alert("Reaction failed", error?.message || "Please try again.");
//       }
//     },
//     [currentUserId, reactionMessage],
//   );

//   const copyMessage = useCallback(async (message: Message) => {
//     setSelectedMessage(null);
//     await Clipboard.setStringAsync(displayBody(message));
//   }, []);

//   const shareMessage = useCallback(async (message: Message) => {
//     setSelectedMessage(null);
//     try {
//       await Share.share({ message: displayBody(message) });
//     } catch {}
//   }, []);

//   const forwardMessage = useCallback(
//     (message: Message) => {
//       setSelectedMessage(null);
//       const payload = encodeURIComponent(
//         JSON.stringify({
//           type: message.message_type,
//           body: message.body,
//           mediaPath: message.media_url,
//           mediaUrl: mediaUrls[message.id] || null,
//           sourceChatId: chatId,
//           sourceMessageId: message.id,
//           senderName: profileName(message.sender),
//         }),
//       );
//       router.push(
//         `/(app)/(tabs)/messages?tab=all&forwardPayload=${payload}` as any,
//       );
//     },
//     [chatId, mediaUrls],
//   );

//   const renderItem = useCallback(
//     ({ item }: { item: ListItem }) => {
//       if (item.kind === "date") {
//         return (
//           <View style={styles.dateSeparatorWrap}>
//             <View
//               style={[
//                 styles.dateSeparator,
//                 {
//                   backgroundColor: colors.background,
//                   borderColor: colors.border,
//                 },
//               ]}
//             >
//               <Text
//                 style={[
//                   styles.dateSeparatorText,
//                   { color: colors.textSecondary },
//                 ]}
//               >
//                 {item.label}
//               </Text>
//             </View>
//           </View>
//         );
//       }
//       const message = item.message;
//       return (
//         <MessageBubble
//           item={message}
//           own={message.sender_id === currentUserId}
//           colors={{ ...colors, primary: chatAccent || colors.primary }}
//           mediaUrl={mediaUrls[message.id] || null}
//           onLongPress={(selected) => setSelectedMessage(selected)}
//           onReply={(selected) => {
//             setReplyingTo(selected);
//             requestAnimationFrame(() =>
//               listRef.current?.scrollToEnd({ animated: true }),
//             );
//           }}
//           onImage={(_, url) => setImagePreview(url)}
//         />
//       );
//     },
//     [colors, currentUserId, mediaUrls],
//   );

//   const onScroll = useCallback(
//     (e: any) => {
//       const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
//       const distanceFromEnd =
//         contentSize.height - (contentOffset.y + layoutMeasurement.height);
//       setShowJump(distanceFromEnd > 220);
//       const centerY = contentOffset.y + layoutMeasurement.height / 2;
//       const index = listItems.findIndex((item) => item.kind === "message");
//       if (index >= 0) {
//         const roughIndex = Math.max(
//           0,
//           Math.min(listItems.length - 1, Math.floor(centerY / 90)),
//         );
//         const candidate = listItems[roughIndex];
//         if (candidate?.kind === "message")
//           setFloatingDate(dateLabel(candidate.message.created_at));
//       }
//     },
//     [listItems],
//   );

//   if (loading && !chat) {
//     return (
//       <SafeAreaView
//         style={[styles.safeArea, { backgroundColor: colors.background }]}
//       >
//         <View style={styles.loadingWrap}>
//           <ActivityIndicator size="large" color={colors.primary} />
//           <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
//             Opening conversation...
//           </Text>
//         </View>
//       </SafeAreaView>
//     );
//   }

//   if (!chat) {
//     return (
//       <SafeAreaView
//         style={[styles.safeArea, { backgroundColor: colors.background }]}
//       >
//         <View style={styles.loadingWrap}>
//           <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
//             Conversation not found
//           </Text>
//           <Pressable
//             onPress={handleBack}
//             style={[styles.primaryButton, { backgroundColor: colors.primary }]}
//           >
//             <Text style={styles.primaryButtonText}>Back to Messages</Text>
//           </Pressable>
//         </View>
//       </SafeAreaView>
//     );
//   }

//   const displayName =
//     profileName(otherPerson) !== "User"
//       ? profileName(otherPerson)
//       : chat.name || "Conversation";
//   const avatar = profileAvatar(otherPerson);
//   const canSend = Boolean(messageText.trim()) && !sending;

//   return (
//     <SafeAreaView
//       style={[styles.safeArea, { backgroundColor: colors.background }]}
//     >
//       <KeyboardAvoidingView
//         style={styles.container}
//         behavior={Platform.OS === "ios" ? "padding" : undefined}
//         keyboardVerticalOffset={Platform.OS === "ios" ? 4 : 0}
//       >
//         <View
//           style={[
//             styles.header,
//             {
//               borderBottomColor: colors.divider,
//               backgroundColor: colors.background,
//             },
//           ]}
//         >
//           <Pressable
//             onPress={handleBack}
//             hitSlop={10}
//             style={styles.headerIcon}
//           >
//             <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
//           </Pressable>
//           <Pressable
//             onPress={() => setProfileModalVisible(true)}
//             style={styles.headerIdentity}
//           >
//             <Image
//               source={avatar ? { uri: avatar } : FALLBACK_AVATAR}
//               style={styles.headerAvatar}
//             />
//             <View style={{ flex: 1 }}>
//               <Text
//                 numberOfLines={1}
//                 style={[styles.headerName, { color: colors.textPrimary }]}
//               >
//                 {displayName}
//               </Text>
//               <Text
//                 numberOfLines={1}
//                 style={[styles.headerStatus, { color: colors.textSecondary }]}
//               >
//                 {profileUsername(otherPerson)
//                   ? `@${profileUsername(otherPerson)}`
//                   : "Private conversation"}
//               </Text>
//             </View>
//           </Pressable>
//           <Pressable
//             onPress={() => setMenuVisible(true)}
//             hitSlop={10}
//             style={styles.headerIcon}
//           >
//             <Ionicons
//               name="ellipsis-horizontal"
//               size={22}
//               color={colors.textPrimary}
//             />
//           </Pressable>
//         </View>

//         {floatingDate ? (
//           <View pointerEvents="none" style={styles.floatingDateWrap}>
//             <View
//               style={[
//                 styles.floatingDate,
//                 { backgroundColor: colors.surface, borderColor: colors.border },
//               ]}
//             >
//               <Text
//                 style={[
//                   styles.floatingDateText,
//                   { color: colors.textSecondary },
//                 ]}
//               >
//                 {floatingDate}
//               </Text>
//             </View>
//           </View>
//         ) : null}

//         {searchVisible ? (
//           <View
//             style={[
//               styles.searchBar,
//               { backgroundColor: colors.surface, borderColor: colors.border },
//             ]}
//           >
//             <Ionicons name="search" size={18} color={colors.textSecondary} />
//             <TextInput
//               value={searchText}
//               onChangeText={(text) => {
//                 setSearchText(text);
//                 setSearchIndex(0);
//               }}
//               autoFocus
//               placeholder="Search messages"
//               placeholderTextColor={colors.textSecondary}
//               style={[styles.searchInput, { color: colors.textPrimary }]}
//             />
//             <Text style={[styles.searchCount, { color: colors.textSecondary }]}>
//               {searchMatches.length
//                 ? `${searchIndex + 1}/${searchMatches.length}`
//                 : "0"}
//             </Text>
//             <Pressable
//               onPress={() =>
//                 searchMatches.length &&
//                 setSearchIndex(
//                   (value) =>
//                     (value - 1 + searchMatches.length) % searchMatches.length,
//                 )
//               }
//             >
//               <Ionicons
//                 name="chevron-up"
//                 size={18}
//                 color={colors.textPrimary}
//               />
//             </Pressable>
//             <Pressable
//               onPress={() =>
//                 searchMatches.length &&
//                 setSearchIndex((value) => (value + 1) % searchMatches.length)
//               }
//             >
//               <Ionicons
//                 name="chevron-down"
//                 size={18}
//                 color={colors.textPrimary}
//               />
//             </Pressable>
//             <Pressable
//               onPress={() => {
//                 setSearchVisible(false);
//                 setSearchText("");
//               }}
//             >
//               <Ionicons name="close" size={18} color={colors.textPrimary} />
//             </Pressable>
//           </View>
//         ) : null}

//         {blockedByMe || blockedByThem ? (
//           <View
//             style={[
//               styles.blockBanner,
//               {
//                 backgroundColor: colors.surface,
//                 borderBottomColor: colors.divider,
//               },
//             ]}
//           >
//             <Ionicons name="ban-outline" size={18} color={colors.warning} />
//             <Text
//               style={[styles.blockBannerText, { color: colors.textSecondary }]}
//             >
//               {blockedByMe
//                 ? "You blocked this person."
//                 : "This person has blocked you."}
//             </Text>
//           </View>
//         ) : null}

//         <View style={styles.listWrap}>
//           <FlatList
//             ref={listRef}
//             data={listItems}
//             keyExtractor={(item) => item.id}
//             renderItem={renderItem}
//             onScroll={onScroll}
//             scrollEventThrottle={80}
//             showsVerticalScrollIndicator={false}
//             keyboardShouldPersistTaps="handled"
//             contentContainerStyle={styles.messagesContent}
//             removeClippedSubviews={false}
//             onContentSizeChange={() => {
//               if (!showJump)
//                 requestAnimationFrame(() =>
//                   listRef.current?.scrollToEnd({ animated: false }),
//                 );
//             }}
//             ListEmptyComponent={
//               <View style={styles.emptyChat}>
//                 <Ionicons
//                   name="chatbubble-ellipses-outline"
//                   size={44}
//                   color={colors.textSecondary}
//                 />
//                 <Text
//                   style={[styles.emptyChatTitle, { color: colors.textPrimary }]}
//                 >
//                   Start the conversation
//                 </Text>
//                 <Text
//                   style={[
//                     styles.emptyChatText,
//                     { color: colors.textSecondary },
//                   ]}
//                 >
//                   Send a message to begin chatting.
//                 </Text>
//               </View>
//             }
//             ListFooterComponent={<View style={{ height: 8 }} />}
//           />
//           {showJump ? (
//             <Pressable
//               onPress={() => listRef.current?.scrollToEnd({ animated: true })}
//               style={[
//                 styles.jumpButton,
//                 { backgroundColor: colors.surface, borderColor: colors.border },
//               ]}
//             >
//               <Ionicons name="arrow-down" size={18} color={colors.primary} />
//             </Pressable>
//           ) : null}
//         </View>

//         {replyingTo ? (
//           <View
//             style={[
//               styles.replyComposer,
//               {
//                 backgroundColor: colors.surface,
//                 borderTopColor: colors.divider,
//               },
//             ]}
//           >
//             <View
//               style={[
//                 styles.replyComposerAccent,
//                 { backgroundColor: colors.primary },
//               ]}
//             />
//             <View style={{ flex: 1 }}>
//               <Text
//                 style={[styles.replyComposerTitle, { color: colors.primary }]}
//                 numberOfLines={1}
//               >
//                 Replying to {profileName(replyingTo.sender)}
//               </Text>
//               <Text
//                 style={[
//                   styles.replyComposerText,
//                   { color: colors.textSecondary },
//                 ]}
//                 numberOfLines={1}
//               >
//                 {displayBody(replyingTo)}
//               </Text>
//             </View>
//             <Pressable onPress={() => setReplyingTo(null)}>
//               <Ionicons
//                 name="close-circle"
//                 size={20}
//                 color={colors.textSecondary}
//               />
//             </Pressable>
//           </View>
//         ) : null}

//         {blockedByMe || blockedByThem ? null : recording ? (
//           <View
//             style={[
//               styles.recordingBar,
//               {
//                 backgroundColor: colors.surface,
//                 borderTopColor: colors.divider,
//               },
//             ]}
//           >
//             <View style={styles.recordingDot} />
//             <Text style={[styles.recordingText, { color: colors.textPrimary }]}>
//               Recording 0:{String(recordingSeconds).padStart(2, "0")}
//             </Text>
//             <Pressable onPress={() => stopRecording(true)}>
//               <Ionicons
//                 name="trash-outline"
//                 size={21}
//                 color={colors.textSecondary}
//               />
//             </Pressable>
//             <Pressable
//               onPress={() => stopRecording(false)}
//               style={[styles.recordStop, { backgroundColor: colors.primary }]}
//             >
//               <Ionicons name="send" size={17} color="#fff" />
//             </Pressable>
//           </View>
//         ) : (
//           <View
//             style={[
//               styles.composer,
//               {
//                 backgroundColor: colors.surface,
//                 borderTopColor: colors.divider,
//                 paddingBottom: Math.max(8, insets.bottom > 0 ? 8 : 9),
//               },
//             ]}
//           >
//             <Pressable
//               onPress={() => setAttachmentVisible(true)}
//               style={styles.composerIcon}
//               hitSlop={5}
//             >
//               <Ionicons
//                 name="add-circle-outline"
//                 size={24}
//                 color={colors.primary}
//               />
//             </Pressable>
//             <TextInput
//               value={messageText}
//               onChangeText={setMessageText}
//               placeholder="Message"
//               placeholderTextColor={colors.textSecondary}
//               multiline
//               style={[
//                 styles.input,
//                 {
//                   backgroundColor: colors.background,
//                   borderColor: colors.inputBorder,
//                   color: colors.textPrimary,
//                 },
//               ]}
//             />
//             <Pressable
//               onPress={() => setEmojiVisible(true)}
//               style={styles.composerIcon}
//               hitSlop={5}
//             >
//               <Ionicons
//                 name="happy-outline"
//                 size={23}
//                 color={colors.textSecondary}
//               />
//             </Pressable>
//             <Pressable
//               onPress={() => openCamera("photo")}
//               onLongPress={() => openCamera("video")}
//               delayLongPress={320}
//               style={styles.composerIcon}
//               hitSlop={5}
//             >
//               <Ionicons
//                 name="camera-outline"
//                 size={23}
//                 color={colors.textSecondary}
//               />
//             </Pressable>
//             <Pressable
//               onPress={canSend ? sendText : startRecording}
//               onLongPress={!canSend ? startRecording : undefined}
//               disabled={sending}
//               delayLongPress={260}
//               style={[
//                 styles.sendButton,
//                 {
//                   backgroundColor:
//                     canSend || recording
//                       ? chatAccent || colors.primary
//                       : colors.disabledBackground,
//                 },
//               ]}
//             >
//               {sending ? (
//                 <ActivityIndicator size="small" color="#fff" />
//               ) : (
//                 <Ionicons
//                   name={canSend ? "send" : "mic"}
//                   size={18}
//                   color={canSend ? "#fff" : colors.textSecondary}
//                 />
//               )}
//             </Pressable>
//           </View>
//         )}
//       </KeyboardAvoidingView>

//       <Modal
//         visible={cameraVisible}
//         animationType="slide"
//         onRequestClose={() => {
//           if (!videoRecording) setCameraVisible(false);
//         }}
//       >
//         <View style={styles.cameraScreen}>
//           <CameraView
//             ref={cameraRef}
//             style={StyleSheet.absoluteFill}
//             facing={cameraFacing}
//             mode={cameraMode === "photo" ? "picture" : "video"}
//           />
//           <SafeAreaView style={styles.cameraOverlay}>
//             <View style={styles.cameraTopBar}>
//               <Pressable
//                 onPress={() => {
//                   if (!videoRecording) setCameraVisible(false);
//                 }}
//                 style={styles.cameraCircle}
//               >
//                 <Ionicons name="close" size={22} color="#fff" />
//               </Pressable>
//               <Text style={styles.cameraModeText}>
//                 {cameraMode === "video" ? "Video" : "Photo"}
//               </Text>
//               <Pressable
//                 onPress={() =>
//                   setCameraFacing((value) =>
//                     value === "back" ? "front" : "back",
//                   )
//                 }
//                 style={styles.cameraCircle}
//               >
//                 <Ionicons name="camera-reverse" size={22} color="#fff" />
//               </Pressable>
//             </View>
//             <View style={styles.cameraBottomBar}>
//               <Pressable
//                 onPress={toggleVideo}
//                 style={[styles.captureButton, { borderColor: "#fff" }]}
//               >
//                 <View
//                   style={[
//                     styles.captureInner,
//                     {
//                       backgroundColor:
//                         cameraMode === "video" && videoRecording
//                           ? "#ef4444"
//                           : "#fff",
//                     },
//                   ]}
//                 />
//               </Pressable>
//               {cameraMode === "photo" ? (
//                 <Pressable onPress={takePhoto} style={styles.captureTapHint}>
//                   <Text style={styles.cameraHint}>Tap to take photo</Text>
//                 </Pressable>
//               ) : (
//                 <Pressable onPress={toggleVideo} style={styles.captureTapHint}>
//                   <Text style={styles.cameraHint}>
//                     {videoRecording ? "Tap to stop" : "Tap to record"}
//                   </Text>
//                 </Pressable>
//               )}
//             </View>
//           </SafeAreaView>
//         </View>
//       </Modal>

//       <Modal
//         visible={attachmentVisible}
//         transparent
//         animationType="slide"
//         onRequestClose={() => setAttachmentVisible(false)}
//       >
//         <Pressable
//           style={styles.modalBackdrop}
//           onPress={() => setAttachmentVisible(false)}
//         >
//           <Pressable
//             style={[
//               styles.sheet,
//               {
//                 backgroundColor: colors.surface,
//                 paddingBottom: Math.max(18, insets.bottom + 14),
//               },
//             ]}
//             onPress={(event) => event.stopPropagation()}
//           >
//             <View
//               style={[styles.sheetHandle, { backgroundColor: colors.border }]}
//             />
//             <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
//               Attach
//             </Text>
//             <View style={styles.attachGrid}>
//               <AttachAction
//                 icon="images-outline"
//                 label="Gallery"
//                 color={colors.primary}
//                 onPress={pickPhoto}
//               />
//               <AttachAction
//                 icon="camera-outline"
//                 label="Camera"
//                 color={colors.primary}
//                 onPress={() => openCamera("photo")}
//               />
//               <AttachAction
//                 icon="videocam-outline"
//                 label="Video"
//                 color={colors.primary}
//                 onPress={() => openCamera("video")}
//               />
//               <AttachAction
//                 icon="document-outline"
//                 label="Document"
//                 color={colors.primary}
//                 onPress={pickDocument}
//               />
//               <AttachAction
//                 icon="location-outline"
//                 label="Location"
//                 color={colors.primary}
//                 onPress={sendLocation}
//               />
//               <AttachAction
//                 icon="calendar-outline"
//                 label="Event"
//                 color={colors.primary}
//                 onPress={() => {
//                   setAttachmentVisible(false);
//                   setEventVisible(true);
//                 }}
//               />
//             </View>
//           </Pressable>
//         </Pressable>
//       </Modal>

//       <Modal
//         visible={emojiVisible}
//         transparent
//         animationType="slide"
//         onRequestClose={() => setEmojiVisible(false)}
//       >
//         <Pressable
//           style={styles.modalBackdrop}
//           onPress={() => setEmojiVisible(false)}
//         >
//           <Pressable
//             style={[
//               styles.emojiSheet,
//               {
//                 backgroundColor: colors.surface,
//                 paddingBottom: Math.max(18, insets.bottom + 10),
//               },
//             ]}
//             onPress={(event) => event.stopPropagation()}
//           >
//             <View
//               style={[styles.sheetHandle, { backgroundColor: colors.border }]}
//             />
//             <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
//               Emoji
//             </Text>
//             <ScrollView contentContainerStyle={styles.emojiGrid}>
//               {"😀 😃 😄 😁 😂 🤣 😊 😍 🥰 😎 😘 😜 🤔 😴 😭 😡 👍 👎 👌 ✌️ 🤞 👋 🙏 👏 🙌 ❤️ 💕 💔 🔥 🎉 ⭐ ✅ ❌ 💯 🚀 😂 😮 😢 🤍 🫶 💪 👀 🎉 🎊 🥳"
//                 .split(" ")
//                 .map((emoji) => (
//                   <Pressable
//                     key={emoji}
//                     onPress={() => {
//                       setMessageText((value) => `${value}${emoji}`);
//                       setEmojiVisible(false);
//                     }}
//                     style={styles.emojiPickerButton}
//                   >
//                     <Text style={styles.emojiPickerText}>{emoji}</Text>
//                   </Pressable>
//                 ))}
//             </ScrollView>
//           </Pressable>
//         </Pressable>
//       </Modal>

//       <Modal
//         visible={eventVisible}
//         transparent
//         animationType="fade"
//         onRequestClose={() => setEventVisible(false)}
//       >
//         <View style={styles.modalBackdrop}>
//           <View style={[styles.dialog, { backgroundColor: colors.surface }]}>
//             <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
//               Create event
//             </Text>
//             <TextInput
//               value={eventTitle}
//               onChangeText={setEventTitle}
//               placeholder="Event title"
//               placeholderTextColor={colors.textSecondary}
//               style={[
//                 styles.dialogInput,
//                 {
//                   color: colors.textPrimary,
//                   borderColor: colors.inputBorder,
//                   backgroundColor: colors.background,
//                 },
//               ]}
//             />
//             <TextInput
//               value={eventWhen}
//               onChangeText={setEventWhen}
//               placeholder="When"
//               placeholderTextColor={colors.textSecondary}
//               style={[
//                 styles.dialogInput,
//                 {
//                   color: colors.textPrimary,
//                   borderColor: colors.inputBorder,
//                   backgroundColor: colors.background,
//                 },
//               ]}
//             />
//             <View style={styles.dialogActions}>
//               <Pressable onPress={() => setEventVisible(false)}>
//                 <Text
//                   style={[styles.dialogCancel, { color: colors.textSecondary }]}
//                 >
//                   Cancel
//                 </Text>
//               </Pressable>
//               <Pressable
//                 onPress={sendEvent}
//                 style={[
//                   styles.primaryButtonSmall,
//                   { backgroundColor: colors.primary },
//                 ]}
//               >
//                 <Text style={styles.primaryButtonText}>Send event</Text>
//               </Pressable>
//             </View>
//           </View>
//         </View>
//       </Modal>

//       <Modal
//         visible={Boolean(selectedMessage)}
//         transparent
//         animationType="slide"
//         onRequestClose={() => setSelectedMessage(null)}
//       >
//         <Pressable
//           style={styles.modalBackdrop}
//           onPress={() => setSelectedMessage(null)}
//         >
//           <Pressable
//             style={[
//               styles.actionSheet,
//               {
//                 backgroundColor: colors.surface,
//                 paddingBottom: Math.max(16, insets.bottom + 10),
//               },
//             ]}
//             onPress={(event) => event.stopPropagation()}
//           >
//             <View
//               style={[styles.sheetHandle, { backgroundColor: colors.border }]}
//             />
//             <Text
//               style={[styles.actionTitle, { color: colors.textPrimary }]}
//               numberOfLines={2}
//             >
//               {selectedMessage ? displayBody(selectedMessage) : "Message"}
//             </Text>
//             <ActionRow
//               icon="arrow-undo-outline"
//               label="Reply"
//               colors={colors}
//               onPress={() => {
//                 const value = selectedMessage;
//                 setSelectedMessage(null);
//                 if (value) setReplyingTo(value);
//               }}
//             />
//             <ActionRow
//               icon="happy-outline"
//               label="React"
//               colors={colors}
//               onPress={() => {
//                 const value = selectedMessage;
//                 setSelectedMessage(null);
//                 setReactionMessage(value);
//                 setReactionVisible(true);
//               }}
//             />
//             {selectedMessage &&
//             selectedMessage.sender_id === currentUserId &&
//             !selectedMessage.meta.deleted &&
//             (selectedMessage.message_type === "text" ||
//               selectedMessage.message_type === "image") ? (
//               <ActionRow
//                 icon="create-outline"
//                 label="Edit"
//                 colors={colors}
//                 onPress={() =>
//                   selectedMessage && beginEditMessage(selectedMessage)
//                 }
//               />
//             ) : null}
//             {selectedMessage &&
//             selectedMessage.sender_id === currentUserId &&
//             !selectedMessage.meta.deleted ? (
//               <ActionRow
//                 icon="trash-outline"
//                 label="Delete"
//                 danger
//                 colors={colors}
//                 onPress={() =>
//                   selectedMessage && deleteMessage(selectedMessage)
//                 }
//               />
//             ) : null}
//             <ActionRow
//               icon="copy-outline"
//               label="Copy"
//               colors={colors}
//               onPress={() => selectedMessage && copyMessage(selectedMessage)}
//             />
//             <ActionRow
//               icon="share-outline"
//               label="Forward"
//               colors={colors}
//               onPress={() => selectedMessage && forwardMessage(selectedMessage)}
//             />
//             <ActionRow
//               icon="share-social-outline"
//               label="Share text"
//               colors={colors}
//               onPress={() => selectedMessage && shareMessage(selectedMessage)}
//             />
//           </Pressable>
//         </Pressable>
//       </Modal>

//       <Modal
//         visible={reactionVisible}
//         transparent
//         animationType="fade"
//         onRequestClose={() => setReactionVisible(false)}
//       >
//         <Pressable
//           style={styles.modalBackdrop}
//           onPress={() => {
//             setReactionVisible(false);
//           }}
//         >
//           <View
//             style={[
//               styles.reactionSheet,
//               { backgroundColor: colors.surface, borderColor: colors.border },
//             ]}
//           >
//             <Text style={[styles.actionTitle, { color: colors.textPrimary }]}>
//               React
//             </Text>
//             <ScrollView
//               horizontal
//               showsHorizontalScrollIndicator={false}
//               contentContainerStyle={styles.reactionPickerRow}
//             >
//               {reactionChoices.map((emoji) => (
//                 <Pressable
//                   key={emoji}
//                   onPress={() => reactToMessage(emoji)}
//                   style={styles.reactionPickerButton}
//                 >
//                   <Text style={styles.reactionPickerEmoji}>{emoji}</Text>
//                 </Pressable>
//               ))}
//             </ScrollView>
//           </View>
//         </Pressable>
//       </Modal>

//       <Modal
//         visible={editVisible}
//         transparent
//         animationType="fade"
//         onRequestClose={() => setEditVisible(false)}
//       >
//         <View style={styles.modalBackdrop}>
//           <View style={[styles.dialog, { backgroundColor: colors.surface }]}>
//             <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
//               Edit message
//             </Text>
//             <TextInput
//               autoFocus
//               multiline
//               value={editMessageValue}
//               onChangeText={setEditMessageValue}
//               placeholder="Message"
//               placeholderTextColor={colors.textSecondary}
//               style={[
//                 styles.editInput,
//                 {
//                   color: colors.textPrimary,
//                   backgroundColor: colors.background,
//                   borderColor: colors.inputBorder,
//                 },
//               ]}
//             />
//             <View style={styles.dialogActions}>
//               <Pressable
//                 onPress={() => {
//                   setEditVisible(false);
//                   setEditingMessage(null);
//                 }}
//               >
//                 <Text
//                   style={[styles.dialogCancel, { color: colors.textSecondary }]}
//                 >
//                   Cancel
//                 </Text>
//               </Pressable>
//               <Pressable
//                 onPress={saveEditedMessage}
//                 style={[
//                   styles.primaryButtonSmall,
//                   { backgroundColor: colors.primary },
//                 ]}
//               >
//                 <Text style={styles.primaryButtonText}>Save</Text>
//               </Pressable>
//             </View>
//           </View>
//         </View>
//       </Modal>

//       <Modal
//         visible={menuVisible}
//         transparent
//         animationType="slide"
//         onRequestClose={() => setMenuVisible(false)}
//       >
//         <Pressable
//           style={styles.modalBackdrop}
//           onPress={() => setMenuVisible(false)}
//         >
//           <Pressable
//             style={[
//               styles.actionSheet,
//               {
//                 backgroundColor: colors.surface,
//                 paddingBottom: Math.max(16, insets.bottom + 10),
//               },
//             ]}
//             onPress={(event) => event.stopPropagation()}
//           >
//             <View
//               style={[styles.sheetHandle, { backgroundColor: colors.border }]}
//             />
//             <Text style={[styles.actionTitle, { color: colors.textPrimary }]}>
//               {displayName}
//             </Text>
//             <ActionRow
//               icon="search-outline"
//               label="Search"
//               colors={colors}
//               onPress={() => {
//                 setMenuVisible(false);
//                 setSearchVisible(true);
//               }}
//             />
//             <ActionRow
//               icon="person-outline"
//               label="View profile"
//               colors={colors}
//               onPress={() => {
//                 setMenuVisible(false);
//                 setProfileModalVisible(true);
//               }}
//             />
//             <ActionRow
//               icon="call-outline"
//               label="Voice call"
//               colors={colors}
//               onPress={() => sendCallRequest("voice")}
//             />
//             <ActionRow
//               icon="videocam-outline"
//               label="Video call"
//               colors={colors}
//               onPress={() => sendCallRequest("video")}
//             />
//             <ActionRow
//               icon="phone-portrait-outline"
//               label="Phone call"
//               colors={colors}
//               onPress={() => sendCallRequest("phone")}
//             />
//             <ActionRow
//               icon="play-outline"
//               label="Play chat"
//               colors={colors}
//               onPress={() => {
//                 setMenuVisible(false);
//                 requestAnimationFrame(() =>
//                   listRef.current?.scrollToEnd({ animated: false }),
//                 );
//               }}
//             />
//             <ActionRow
//               icon="download-outline"
//               label="Export chat"
//               colors={colors}
//               onPress={async () => {
//                 setMenuVisible(false);
//                 await Share.share({
//                   message: messages
//                     .map(
//                       (m) =>
//                         `${m.sender_id === currentUserId ? "You" : displayName}: ${displayBody(m)}`,
//                     )
//                     .join("\n"),
//                 });
//               }}
//             />
//             <ActionRow
//               icon="color-palette-outline"
//               label="Chat theme"
//               colors={colors}
//               onPress={() => {
//                 setMenuVisible(false);
//                 setThemeVisible(true);
//               }}
//             />
//             <ActionRow
//               icon="flag-outline"
//               label="Report"
//               colors={colors}
//               onPress={reportUser}
//             />
//             <ActionRow
//               icon="ban-outline"
//               label={blockedByMe ? "Blocked" : "Block"}
//               danger
//               colors={colors}
//               onPress={blockUser}
//             />
//           </Pressable>
//         </Pressable>
//       </Modal>

//       <Modal
//         visible={Boolean(incomingCall)}
//         transparent
//         animationType="fade"
//         onRequestClose={() => setIncomingCall(null)}
//       >
//         <View style={styles.modalBackdrop}>
//           <View
//             style={[styles.incomingCall, { backgroundColor: colors.surface }]}
//           >
//             <View
//               style={[
//                 styles.incomingCallIcon,
//                 { backgroundColor: colors.primary },
//               ]}
//             >
//               <Ionicons
//                 name={incomingCall?.callType === "video" ? "videocam" : "call"}
//                 size={25}
//                 color="#fff"
//               />
//             </View>
//             <Text style={[styles.profileName, { color: colors.textPrimary }]}>
//               {profileName(otherPerson)}
//             </Text>
//             <Text
//               style={[styles.profilePrivate, { color: colors.textSecondary }]}
//             >
//               {incomingCall?.callType === "video"
//                 ? "Incoming video call"
//                 : incomingCall?.callType === "phone"
//                   ? "Incoming phone call"
//                   : "Incoming voice call"}
//             </Text>
//             <View style={styles.callActions}>
//               <Pressable
//                 onPress={() =>
//                   incomingCall && respondToCall(incomingCall.id, "declined")
//                 }
//                 style={[styles.callAction, { backgroundColor: "#dc2626" }]}
//               >
//                 <Ionicons name="close" size={24} color="#fff" />
//               </Pressable>
//               <Pressable
//                 onPress={() =>
//                   incomingCall && respondToCall(incomingCall.id, "accepted")
//                 }
//                 style={[styles.callAction, { backgroundColor: "#16a34a" }]}
//               >
//                 <Ionicons name="call" size={24} color="#fff" />
//               </Pressable>
//             </View>
//           </View>
//         </View>
//       </Modal>

//       <Modal
//         visible={Boolean(imagePreview)}
//         transparent
//         animationType="fade"
//         onRequestClose={() => setImagePreview(null)}
//       >
//         <Pressable
//           style={styles.imageViewer}
//           onPress={() => setImagePreview(null)}
//         >
//           {imagePreview ? (
//             <Image
//               source={{ uri: imagePreview }}
//               style={styles.fullImage}
//               resizeMode="contain"
//             />
//           ) : null}
//           <View style={styles.imageClose}>
//             <Ionicons name="close" size={24} color="#fff" />
//           </View>
//         </Pressable>
//       </Modal>

//       <Modal
//         visible={themeVisible}
//         transparent
//         animationType="fade"
//         onRequestClose={() => setThemeVisible(false)}
//       >
//         <Pressable
//           style={styles.modalBackdrop}
//           onPress={() => setThemeVisible(false)}
//         >
//           <Pressable
//             style={[styles.themeDialog, { backgroundColor: colors.surface }]}
//             onPress={(event) => event.stopPropagation()}
//           >
//             <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
//               Chat theme
//             </Text>
//             <Text
//               style={[styles.profilePrivate, { color: colors.textSecondary }]}
//             >
//               Choose an accent for this chat. It is local to this device until
//               chat settings are added to the database.
//             </Text>
//             {[colors.primary, "#7C3AED", "#DB2777", "#059669"].map((accent) => (
//               <Pressable
//                 key={accent}
//                 onPress={() => {
//                   setChatAccent(accent);
//                   setThemeVisible(false);
//                 }}
//                 style={styles.themeChoice}
//               >
//                 <View
//                   style={[styles.themeSwatch, { backgroundColor: accent }]}
//                 />
//                 <Text
//                   style={[styles.actionRowText, { color: colors.textPrimary }]}
//                 >
//                   {accent === colors.primary ? "1Go Azure" : "Accent"}
//                 </Text>
//                 {chatAccent === accent ? (
//                   <Ionicons name="checkmark" size={18} color={accent} />
//                 ) : null}
//               </Pressable>
//             ))}
//           </Pressable>
//         </Pressable>
//       </Modal>

//       <Modal
//         visible={profileModalVisible}
//         transparent
//         animationType="fade"
//         onRequestClose={() => setProfileModalVisible(false)}
//       >
//         <Pressable
//           style={styles.modalBackdrop}
//           onPress={() => setProfileModalVisible(false)}
//         >
//           <Pressable
//             style={[styles.profileDialog, { backgroundColor: colors.surface }]}
//             onPress={(event) => event.stopPropagation()}
//           >
//             <Image
//               source={avatar ? { uri: avatar } : FALLBACK_AVATAR}
//               style={styles.profileAvatarLarge}
//             />
//             <Text style={[styles.profileName, { color: colors.textPrimary }]}>
//               {displayName}
//             </Text>
//             {profileUsername(otherPerson) ? (
//               <Text
//                 style={[
//                   styles.profileUsername,
//                   { color: colors.textSecondary },
//                 ]}
//               >
//                 @{profileUsername(otherPerson)}
//               </Text>
//             ) : null}
//             <Text
//               style={[styles.profilePrivate, { color: colors.textSecondary }]}
//             >
//               Private conversation
//             </Text>
//             <Pressable
//               onPress={() => setProfileModalVisible(false)}
//               style={[
//                 styles.primaryButton,
//                 { backgroundColor: colors.primary },
//               ]}
//             >
//               <Text style={styles.primaryButtonText}>Close</Text>
//             </Pressable>
//           </Pressable>
//         </Pressable>
//       </Modal>
//     </SafeAreaView>
//   );
// }

// function AttachAction({
//   icon,
//   label,
//   color,
//   onPress,
// }: {
//   icon: any;
//   label: string;
//   color: string;
//   onPress: () => void;
// }) {
//   return (
//     <Pressable onPress={onPress} style={styles.attachAction}>
//       <View style={[styles.attachCircle, { backgroundColor: `${color}18` }]}>
//         <Ionicons name={icon} size={23} color={color} />
//       </View>
//       <Text style={styles.attachLabel}>{label}</Text>
//     </Pressable>
//   );
// }

// function ActionRow({
//   icon,
//   label,
//   colors,
//   onPress,
//   danger = false,
// }: {
//   icon: any;
//   label: string;
//   colors: ThemeColors;
//   onPress: () => void;
//   danger?: boolean;
// }) {
//   return (
//     <Pressable onPress={onPress} style={styles.actionRow}>
//       <Ionicons
//         name={icon}
//         size={21}
//         color={danger ? "#dc2626" : colors.textPrimary}
//       />
//       <Text
//         style={[
//           styles.actionRowText,
//           { color: danger ? "#dc2626" : colors.textPrimary },
//         ]}
//       >
//         {label}
//       </Text>
//       <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
//     </Pressable>
//   );
// }

// const styles = StyleSheet.create({
//   safeArea: { flex: 1 },
//   container: { flex: 1 },
//   header: {
//     minHeight: 62,
//     paddingHorizontal: 10,
//     flexDirection: "row",
//     alignItems: "center",
//     borderBottomWidth: 1,
//   },
//   headerIcon: {
//     width: 38,
//     height: 38,
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   headerIdentity: {
//     flex: 1,
//     flexDirection: "row",
//     alignItems: "center",
//     paddingHorizontal: 4,
//   },
//   headerAvatar: {
//     width: 39,
//     height: 39,
//     borderRadius: 20,
//     marginHorizontal: 7,
//   },
//   headerName: { fontSize: 15, fontWeight: "800" },
//   headerStatus: { fontSize: 11, marginTop: 2 },
//   listWrap: { flex: 1 },
//   messagesContent: {
//     paddingHorizontal: 12,
//     paddingTop: 10,
//     paddingBottom: 10,
//     flexGrow: 1,
//   },
//   messageRow: { width: "100%", marginVertical: 4 },
//   rowOwn: { alignItems: "flex-end" },
//   rowOther: { alignItems: "flex-start" },
//   messageBubble: {
//     maxWidth: "84%",
//     borderWidth: 1,
//     borderRadius: 17,
//     paddingHorizontal: 11,
//     paddingVertical: 8,
//   },
//   bodyText: { fontSize: 14, lineHeight: 20 },
//   emojiBubble: {
//     backgroundColor: "transparent",
//     borderWidth: 0,
//     paddingHorizontal: 2,
//   },
//   emojiMessage: { fontSize: 45, lineHeight: 54 },
//   imageMessage: { width: 235, height: 235, borderRadius: 12 },
//   caption: { marginTop: 7, fontSize: 13, lineHeight: 18 },
//   deletedText: { fontSize: 13, fontStyle: "italic" },
//   messageFooter: {
//     flexDirection: "row",
//     alignItems: "center",
//     justifyContent: "flex-end",
//     gap: 3,
//     marginTop: 3,
//   },
//   messageTime: { fontSize: 10.5 },
//   editedText: { fontSize: 9.5, marginTop: 2, textAlign: "right" },
//   replyPreview: { borderLeftWidth: 3, paddingLeft: 8, marginBottom: 6 },
//   replyName: { fontSize: 11, fontWeight: "800" },
//   replyBody: { fontSize: 11, marginTop: 2 },
//   reactionSummary: {
//     flexDirection: "row",
//     flexWrap: "wrap",
//     gap: 4,
//     marginTop: 6,
//   },
//   reactionPill: {
//     flexDirection: "row",
//     alignItems: "center",
//     borderWidth: 1,
//     borderRadius: 12,
//     paddingHorizontal: 6,
//     paddingVertical: 2,
//   },
//   reactionEmoji: { fontSize: 13 },
//   reactionCount: { fontSize: 10, marginLeft: 3 },
//   audioBubble: {
//     width: 230,
//     minHeight: 58,
//     borderRadius: 16,
//     borderWidth: 1,
//     flexDirection: "row",
//     alignItems: "center",
//     padding: 9,
//   },
//   audioPlay: {
//     width: 35,
//     height: 35,
//     borderRadius: 18,
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   audioContent: { flex: 1, marginLeft: 9 },
//   audioTitleLine: {
//     flexDirection: "row",
//     justifyContent: "space-between",
//     alignItems: "center",
//   },
//   audioTitle: { fontSize: 12.5, fontWeight: "700" },
//   audioTime: { fontSize: 10 },
//   audioTrack: { height: 4, borderRadius: 2, marginTop: 8, overflow: "hidden" },
//   audioFill: { height: 4, borderRadius: 2 },
//   videoBubble: {
//     width: 250,
//     height: 210,
//     borderRadius: 14,
//     overflow: "hidden",
//     borderWidth: 1,
//   },
//   videoView: { flex: 1 },
//   locationCard: {
//     flexDirection: "row",
//     alignItems: "center",
//     gap: 9,
//     minWidth: 210,
//   },
//   eventCard: {
//     flexDirection: "row",
//     alignItems: "center",
//     gap: 9,
//     minWidth: 210,
//   },
//   activityTitle: { fontSize: 13, fontWeight: "800" },
//   activitySub: { fontSize: 11, marginTop: 2 },
//   dateSeparatorWrap: { alignItems: "center", marginVertical: 8 },
//   dateSeparator: {
//     borderWidth: 1,
//     borderRadius: 12,
//     paddingHorizontal: 10,
//     paddingVertical: 4,
//   },
//   dateSeparatorText: { fontSize: 10.5, fontWeight: "700" },
//   floatingDateWrap: {
//     position: "absolute",
//     zIndex: 20,
//     top: 72,
//     width: "100%",
//     alignItems: "center",
//     pointerEvents: "none",
//   },
//   floatingDate: {
//     borderWidth: 1,
//     borderRadius: 12,
//     paddingHorizontal: 10,
//     paddingVertical: 4,
//   },
//   floatingDateText: { fontSize: 10.5, fontWeight: "700" },
//   jumpButton: {
//     position: "absolute",
//     right: 13,
//     bottom: 12,
//     width: 38,
//     height: 38,
//     borderRadius: 19,
//     borderWidth: 1,
//     alignItems: "center",
//     justifyContent: "center",
//     shadowColor: "#000",
//     shadowOpacity: 0.12,
//     shadowRadius: 5,
//     elevation: 2,
//   },
//   searchBar: {
//     minHeight: 45,
//     margin: 9,
//     borderRadius: 13,
//     borderWidth: 1,
//     paddingHorizontal: 10,
//     flexDirection: "row",
//     alignItems: "center",
//     gap: 7,
//   },
//   searchInput: { flex: 1, height: 40, fontSize: 13 },
//   searchCount: { fontSize: 10 },
//   composer: {
//     flexDirection: "row",
//     alignItems: "flex-end",
//     gap: 5,
//     paddingHorizontal: 8,
//     paddingTop: 8,
//     borderTopWidth: 1,
//   },
//   composerIcon: {
//     width: 33,
//     height: 43,
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   input: {
//     flex: 1,
//     minHeight: 43,
//     maxHeight: 108,
//     borderRadius: 15,
//     borderWidth: 1,
//     paddingHorizontal: 12,
//     paddingVertical: 10,
//     fontSize: 14,
//   },
//   sendButton: {
//     width: 43,
//     height: 43,
//     borderRadius: 15,
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   recordingBar: {
//     minHeight: 60,
//     paddingHorizontal: 12,
//     flexDirection: "row",
//     alignItems: "center",
//     gap: 10,
//     borderTopWidth: 1,
//   },
//   recordingDot: {
//     width: 9,
//     height: 9,
//     borderRadius: 5,
//     backgroundColor: "#ef4444",
//   },
//   recordingText: { flex: 1, fontSize: 13, fontWeight: "700" },
//   recordStop: {
//     width: 38,
//     height: 38,
//     borderRadius: 19,
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   replyComposer: {
//     flexDirection: "row",
//     alignItems: "center",
//     minHeight: 48,
//     paddingHorizontal: 11,
//     borderTopWidth: 1,
//     gap: 8,
//   },
//   replyComposerAccent: { width: 3, height: 34, borderRadius: 2 },
//   replyComposerTitle: { fontSize: 11.5, fontWeight: "800" },
//   replyComposerText: { fontSize: 11, marginTop: 2 },
//   loadingWrap: {
//     flex: 1,
//     alignItems: "center",
//     justifyContent: "center",
//     padding: 24,
//   },
//   loadingText: { marginTop: 12, fontSize: 13 },
//   emptyTitle: { fontSize: 18, fontWeight: "800", marginBottom: 18 },
//   emptyChat: {
//     flex: 1,
//     minHeight: 320,
//     alignItems: "center",
//     justifyContent: "center",
//     paddingHorizontal: 30,
//   },
//   emptyChatTitle: { fontSize: 16, fontWeight: "800", marginTop: 11 },
//   emptyChatText: {
//     fontSize: 13,
//     lineHeight: 19,
//     marginTop: 5,
//     textAlign: "center",
//   },
//   primaryButton: {
//     minHeight: 43,
//     borderRadius: 12,
//     paddingHorizontal: 18,
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   primaryButtonSmall: {
//     minHeight: 40,
//     borderRadius: 11,
//     paddingHorizontal: 15,
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   primaryButtonText: { color: "#fff", fontSize: 13, fontWeight: "800" },
//   modalBackdrop: {
//     flex: 1,
//     backgroundColor: "rgba(0,0,0,.48)",
//     justifyContent: "flex-end",
//   },
//   sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18 },
//   actionSheet: {
//     borderTopLeftRadius: 22,
//     borderTopRightRadius: 22,
//     padding: 18,
//   },
//   sheetHandle: {
//     width: 38,
//     height: 4,
//     borderRadius: 2,
//     alignSelf: "center",
//     marginBottom: 14,
//   },
//   sheetTitle: { fontSize: 17, fontWeight: "800", marginBottom: 14 },
//   attachGrid: {
//     flexDirection: "row",
//     flexWrap: "wrap",
//     justifyContent: "space-between",
//   },
//   attachAction: { width: "31%", alignItems: "center", marginBottom: 18 },
//   attachCircle: {
//     width: 50,
//     height: 50,
//     borderRadius: 25,
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   attachLabel: { marginTop: 6, fontSize: 11, color: "#667085" },
//   dialog: { marginHorizontal: 22, borderRadius: 18, padding: 18 },
//   dialogInput: {
//     height: 45,
//     borderWidth: 1,
//     borderRadius: 12,
//     paddingHorizontal: 12,
//     fontSize: 13,
//     marginBottom: 9,
//   },
//   dialogActions: {
//     flexDirection: "row",
//     alignItems: "center",
//     justifyContent: "flex-end",
//     gap: 16,
//     marginTop: 5,
//   },
//   dialogCancel: { fontSize: 13, fontWeight: "700" },
//   actionTitle: { fontSize: 15, fontWeight: "800", marginBottom: 8 },
//   actionRow: {
//     minHeight: 48,
//     flexDirection: "row",
//     alignItems: "center",
//     gap: 12,
//     borderTopWidth: StyleSheet.hairlineWidth,
//     borderTopColor: "rgba(127,127,127,.15)",
//   },
//   actionRowText: { flex: 1, fontSize: 13, fontWeight: "650" as any },
//   reactionSheet: {
//     marginHorizontal: 22,
//     borderRadius: 18,
//     borderWidth: 1,
//     padding: 16,
//     marginBottom: 35,
//   },
//   reactionPickerRow: { gap: 8 },
//   reactionPickerButton: {
//     width: 44,
//     height: 44,
//     borderRadius: 22,
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   reactionPickerEmoji: { fontSize: 28 },
//   emojiSheet: {
//     borderTopLeftRadius: 22,
//     borderTopRightRadius: 22,
//     padding: 18,
//     maxHeight: "62%",
//   },
//   emojiGrid: {
//     flexDirection: "row",
//     flexWrap: "wrap",
//     justifyContent: "space-between",
//     paddingBottom: 5,
//   },
//   emojiPickerButton: {
//     width: "12.5%",
//     aspectRatio: 1,
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   emojiPickerText: { fontSize: 27 },
//   editInput: {
//     minHeight: 110,
//     maxHeight: 180,
//     borderWidth: 1,
//     borderRadius: 12,
//     padding: 12,
//     textAlignVertical: "top",
//     fontSize: 14,
//   },
//   incomingCall: {
//     marginHorizontal: 28,
//     borderRadius: 22,
//     padding: 24,
//     alignItems: "center",
//   },
//   incomingCallIcon: {
//     width: 58,
//     height: 58,
//     borderRadius: 29,
//     alignItems: "center",
//     justifyContent: "center",
//     marginBottom: 12,
//   },
//   callActions: { flexDirection: "row", gap: 28, marginTop: 15 },
//   callAction: {
//     width: 52,
//     height: 52,
//     borderRadius: 26,
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   cameraScreen: { flex: 1, backgroundColor: "#000" },
//   cameraOverlay: { flex: 1, justifyContent: "space-between" },
//   cameraTopBar: {
//     flexDirection: "row",
//     alignItems: "center",
//     justifyContent: "space-between",
//     paddingHorizontal: 14,
//     paddingTop: 8,
//   },
//   cameraCircle: {
//     width: 40,
//     height: 40,
//     borderRadius: 20,
//     backgroundColor: "rgba(0,0,0,.36)",
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   cameraModeText: { color: "#fff", fontSize: 14, fontWeight: "800" },
//   cameraBottomBar: { alignItems: "center", paddingBottom: 26 },
//   captureButton: {
//     width: 76,
//     height: 76,
//     borderRadius: 38,
//     borderWidth: 4,
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   captureInner: { width: 62, height: 62, borderRadius: 31 },
//   captureTapHint: { marginTop: 11 },
//   cameraHint: { color: "#fff", fontSize: 11, fontWeight: "700" },
//   imageViewer: {
//     flex: 1,
//     backgroundColor: "#000",
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   fullImage: { width: "100%", height: "100%" },
//   imageClose: {
//     position: "absolute",
//     top: 46,
//     right: 18,
//     width: 40,
//     height: 40,
//     borderRadius: 20,
//     backgroundColor: "rgba(0,0,0,.45)",
//     alignItems: "center",
//     justifyContent: "center",
//   },
//   profileDialog: {
//     marginHorizontal: 28,
//     borderRadius: 21,
//     padding: 22,
//     alignItems: "center",
//   },
//   profileAvatarLarge: {
//     width: 88,
//     height: 88,
//     borderRadius: 44,
//     marginBottom: 12,
//   },
//   profileName: { fontSize: 18, fontWeight: "800" },
//   profileUsername: { fontSize: 12, marginTop: 3 },
//   profilePrivate: { fontSize: 12, marginVertical: 16, textAlign: "center" },
//   blockBanner: {
//     minHeight: 42,
//     paddingHorizontal: 13,
//     flexDirection: "row",
//     alignItems: "center",
//     gap: 8,
//     borderBottomWidth: 1,
//   },
//   blockBannerText: { flex: 1, fontSize: 11.5 },
//   themeDialog: { marginHorizontal: 26, borderRadius: 20, padding: 20 },
//   themeChoice: {
//     minHeight: 48,
//     flexDirection: "row",
//     alignItems: "center",
//     gap: 12,
//     borderTopWidth: StyleSheet.hairlineWidth,
//     borderTopColor: "rgba(127,127,127,.15)",
//   },
//   themeSwatch: { width: 28, height: 28, borderRadius: 14 },
// });
