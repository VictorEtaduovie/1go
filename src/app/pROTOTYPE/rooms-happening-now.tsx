// import React, { useCallback, useEffect, useState } from "react";
// import {
//   Alert,
//   Image,
//   Pressable,
//   RefreshControl,
//   ScrollView,
//   StyleSheet,
//   Text,
//   useColorScheme,
//   useWindowDimensions,
//   View,
// } from "react-native";
// import { SafeAreaView } from "react-native-safe-area-context";
// import { Ionicons } from "@expo/vector-icons";
// import { router } from "expo-router";

// import { themes } from "@/theme/colors";
// import { useAuth } from "@/features/auth/AuthProvider";
// import { supabase } from "@/lib/supabase";

// const electricAzure = themes.electricAzure;

// type LiveRoom = {
//   id: string;
//   name: string;
//   description: string | null;
//   current_participants: number;
//   max_participants: number;
//   start_time: string;
//   expires_at: string | null;
// };

// export default function RoomsHappeningNowScreen() {
//   const colorScheme = useColorScheme();
//   const { height, width } = useWindowDimensions();

//   const colors =
//     colorScheme === "dark" ? electricAzure.dark : electricAzure.light;

//   const isDark = colorScheme === "dark";

//   const { session, setOnboardingStep, refreshSession } = useAuth();

//   const [rooms, setRooms] = useState<LiveRoom[]>([]);
//   const [isLoading, setIsLoading] = useState(true);
//   const [isRefreshing, setIsRefreshing] = useState(false);
//   const [isFinishing, setIsFinishing] = useState(false);

//   const isSmallScreen = height < 700;
//   const isVerySmallScreen = height < 640;

//   const horizontalPadding = Math.max(22, Math.min(30, width * 0.075));

//   const liveColor = isDark ? "#EF4444" : "#DC2626";

//   /*
//    * ============================================================
//    * LOAD LIVE ROOMS
//    * ============================================================
//    *
//    * We intentionally do not use hardcoded rooms.
//    *
//    * The database is the source of truth.
//    *
//    * A room is considered happening now when:
//    *
//    * - status = active
//    * - visibility = public
//    * - start_time has already arrived
//    * - expires_at is either null or still in the future
//    */

//   const loadRooms = useCallback(
//     async (refresh = false) => {
//       if (!session?.userId) {
//         setIsLoading(false);
//         setIsRefreshing(false);
//         return;
//       }

//       try {
//         if (refresh) {
//           setIsRefreshing(true);
//         } else {
//           setIsLoading(true);
//         }

//         const now = new Date().toISOString();

//         const { data, error } = await supabase
//           .from("rooms")
//           .select(
//             [
//               "id",
//               "name",
//               "description",
//               "current_participants",
//               "max_participants",
//               "start_time",
//               "expires_at",
//             ].join(", "),
//           )
//           .eq("status", "active")
//           .eq("visibility", "public")
//           .lte("start_time", now)
//           .or(`expires_at.is.null,expires_at.gt.${now}`)
//           .order("current_participants", {
//             ascending: false,
//           })
//           .order("created_at", {
//             ascending: false,
//           })
//           .limit(20);

//         if (error) {
//           throw error;
//         }

//         setRooms((data ?? []) as LiveRoom[]);
//       } catch (error) {
//         console.error(
//           "[1Go Rooms Happening Now] Failed to load live rooms:",
//           error,
//         );

//         Alert.alert(
//           "Unable to load rooms",
//           error instanceof Error
//             ? error.message
//             : "We couldn't load live rooms right now. Please try again.",
//         );
//       } finally {
//         setIsLoading(false);
//         setIsRefreshing(false);
//       }
//     },
//     [session?.userId],
//   );

//   useEffect(() => {
//     void loadRooms();
//   }, [loadRooms]);

//   /*
//    * ============================================================
//    * MOVE TO COMPLETION SCREEN
//    * ============================================================
//    *
//    * This screen does NOT complete onboarding.
//    *
//    * It changes the persisted state to:
//    *
//    * rooms
//    *
//    * Then it opens:
//    *
//    * onboarding/complete.tsx
//    *
//    * The complete screen is responsible for changing:
//    *
//    * rooms → complete
//    */

//   const goToCompletionScreen = async () => {
//     if (isFinishing) {
//       return;
//     }

//     if (!session?.userId) {
//       Alert.alert(
//         "Session unavailable",
//         "Your account session could not be found. Please try again.",
//       );
//       return;
//     }

//     setIsFinishing(true);

//     try {
//       /*
//        * Persist this onboarding stage.
//        *
//        * This means that if the app is closed before the user
//        * presses Enter 1Go, the app can resume here.
//        */
//       await setOnboardingStep("rooms");

//       await refreshSession();

//       router.replace("/(auth)/onboarding/complete");
//     } catch (error) {
//       console.error("[1Go Rooms Happening Now] Failed to continue:", error);

//       Alert.alert(
//         "Unable to continue",
//         error instanceof Error
//           ? error.message
//           : "We couldn't continue to the next step. Please try again.",
//       );
//     } finally {
//       setIsFinishing(false);
//     }
//   };

//   const handleFinish = () => {
//     void goToCompletionScreen();
//   };

//   const handleSkip = () => {
//     void goToCompletionScreen();
//   };

//   /*
//    * ============================================================
//    * LOADING STATE
//    * ============================================================
//    */

//   if (isLoading) {
//     return (
//       <SafeAreaView
//         style={[
//           styles.safeArea,
//           {
//             backgroundColor: colors.background,
//           },
//         ]}
//       >
//         <View style={styles.loadingState}>
//           <Ionicons name="radio-outline" size={30} color={colors.primary} />

//           <Text
//             style={[
//               styles.loadingTitle,
//               {
//                 color: colors.textPrimary,
//               },
//             ]}
//           >
//             Finding live rooms
//           </Text>

//           <Text
//             style={[
//               styles.loadingDescription,
//               {
//                 color: colors.textSecondary,
//               },
//             ]}
//           >
//             Looking for conversations happening right now…
//           </Text>
//         </View>
//       </SafeAreaView>
//     );
//   }

//   /*
//    * ============================================================
//    * SCREEN
//    * ============================================================
//    */

//   return (
//     <SafeAreaView
//       style={[
//         styles.safeArea,
//         {
//           backgroundColor: colors.background,
//         },
//       ]}
//       edges={["top", "bottom"]}
//     >
//       <View style={styles.container}>
//         {/* =====================================================
//             HEADER
//         ===================================================== */}

//         <View
//           style={[
//             styles.header,
//             {
//               paddingHorizontal: horizontalPadding,
//               paddingTop: isVerySmallScreen ? 7 : 12,
//             },
//           ]}
//         >
//           <Pressable
//             accessibilityRole="button"
//             accessibilityLabel="Go back"
//             hitSlop={10}
//             onPress={() => router.back()}
//             disabled={isFinishing}
//             style={styles.backButton}
//           >
//             <Ionicons
//               name="chevron-back"
//               size={28}
//               color={colors.textSecondary}
//             />
//           </Pressable>

//           <View style={styles.progressRow}>
//             <View
//               style={[
//                 styles.progressTrack,
//                 {
//                   backgroundColor: isDark ? "#25304A" : "#DCE3EF",
//                 },
//               ]}
//             >
//               <View
//                 style={[
//                   styles.progressFill,
//                   {
//                     backgroundColor: colors.primary,
//                   },
//                 ]}
//               />
//             </View>

//             <Text
//               style={[
//                 styles.progressText,
//                 {
//                   color: colors.primary,
//                 },
//               ]}
//             >
//               4 of 4
//             </Text>
//           </View>

//           <Text
//             style={[
//               styles.title,
//               {
//                 color: colors.textPrimary,
//                 fontSize: isVerySmallScreen ? 26 : isSmallScreen ? 28 : 30,
//               },
//             ]}
//           >
//             Rooms happening now
//           </Text>

//           <Text
//             style={[
//               styles.subtitle,
//               {
//                 color: colors.textSecondary,
//               },
//             ]}
//           >
//             Join a live conversation and meet new people.
//           </Text>
//         </View>

//         {/* =====================================================
//             ROOM LIST
//         ===================================================== */}

//         <ScrollView
//           style={styles.roomScroll}
//           contentContainerStyle={[
//             styles.roomContent,
//             {
//               paddingHorizontal: horizontalPadding,
//               paddingTop: isVerySmallScreen ? 18 : 22,
//               paddingBottom: 20,
//             },
//           ]}
//           showsVerticalScrollIndicator={false}
//           keyboardShouldPersistTaps="handled"
//           refreshControl={
//             <RefreshControl
//               refreshing={isRefreshing}
//               onRefresh={() => void loadRooms(true)}
//               tintColor={colors.primary}
//             />
//           }
//         >
//           {rooms.length > 0 ? (
//             rooms.map((room) => (
//               <View key={room.id} style={styles.roomRow}>
//                 {/* =============================================
//                     ROOM IMAGE
//                 ============================================= */}

//                 <View
//                   style={[
//                     styles.roomImageWrapper,
//                     {
//                       backgroundColor: colors.surface,
//                       borderColor: colors.border,
//                     },
//                   ]}
//                 >
//                   <Image
//                     source={require("@/assets/images/icon.png")}
//                     style={styles.roomImage}
//                     resizeMode="cover"
//                   />
//                 </View>

//                 {/* =============================================
//                     ROOM INFORMATION
//                 ============================================= */}

//                 <View style={styles.roomInfo}>
//                   <Text
//                     numberOfLines={1}
//                     style={[
//                       styles.roomName,
//                       {
//                         color: colors.textPrimary,
//                       },
//                     ]}
//                   >
//                     {room.name}
//                   </Text>

//                   <Text
//                     numberOfLines={2}
//                     style={[
//                       styles.roomDescription,
//                       {
//                         color: colors.textSecondary,
//                       },
//                     ]}
//                   >
//                     {room.description ||
//                       "Join the conversation and meet new people."}
//                   </Text>

//                   {/* =========================================
//                       ROOM META
//                   ========================================= */}

//                   <View style={styles.roomMeta}>
//                     <View
//                       style={[
//                         styles.liveBadge,
//                         {
//                           backgroundColor: liveColor,
//                         },
//                       ]}
//                     >
//                       <View style={styles.liveDot} />

//                       <Text style={styles.liveText}>LIVE</Text>
//                     </View>

//                     <View style={styles.peopleCount}>
//                       <Ionicons
//                         name="people-outline"
//                         size={16}
//                         color={colors.textSecondary}
//                       />

//                       <Text
//                         style={[
//                           styles.peopleText,
//                           {
//                             color: colors.textSecondary,
//                           },
//                         ]}
//                       >
//                         {room.current_participants}{" "}
//                         {room.current_participants === 1 ? "person" : "people"}
//                       </Text>
//                     </View>
//                   </View>
//                 </View>
//               </View>
//             ))
//           ) : (
//             <View style={styles.emptyState}>
//               <View
//                 style={[
//                   styles.emptyIcon,
//                   {
//                     backgroundColor: colors.disabledBackground,
//                   },
//                 ]}
//               >
//                 <Ionicons
//                   name="radio-outline"
//                   size={25}
//                   color={colors.textSecondary}
//                 />
//               </View>

//               <Text
//                 style={[
//                   styles.emptyTitle,
//                   {
//                     color: colors.textPrimary,
//                   },
//                 ]}
//               >
//                 No rooms happening right now
//               </Text>

//               <Text
//                 style={[
//                   styles.emptyDescription,
//                   {
//                     color: colors.textSecondary,
//                   },
//                 ]}
//               >
//                 New conversations will appear here as people start chatting.
//               </Text>

//               <Pressable
//                 accessibilityRole="button"
//                 accessibilityLabel="Refresh rooms"
//                 onPress={() => void loadRooms(true)}
//                 style={({ pressed }) => [
//                   styles.refreshButton,
//                   {
//                     backgroundColor: pressed
//                       ? colors.primaryPressed
//                       : colors.primary,
//                     opacity: pressed ? 0.94 : 1,
//                   },
//                 ]}
//               >
//                 <Ionicons name="refresh-outline" size={17} color="#FFFFFF" />

//                 <Text style={styles.refreshText}>Refresh</Text>
//               </Pressable>
//             </View>
//           )}
//         </ScrollView>

//         {/* =====================================================
//             BOTTOM ACTIONS
//         ===================================================== */}

//         <View
//           style={[
//             styles.bottomSection,
//             {
//               paddingHorizontal: horizontalPadding,
//               paddingBottom: isVerySmallScreen ? 7 : 12,
//               backgroundColor: colors.background,
//               borderTopColor: colors.divider,
//             },
//           ]}
//         >
//           <Pressable
//             accessibilityRole="button"
//             accessibilityLabel="Continue to completion"
//             accessibilityState={{
//               disabled: isFinishing,
//             }}
//             disabled={isFinishing}
//             onPress={handleFinish}
//             style={({ pressed }) => [
//               styles.finishButton,
//               {
//                 backgroundColor: pressed
//                   ? colors.primaryPressed
//                   : colors.primary,
//                 opacity: isFinishing ? 0.65 : pressed ? 0.94 : 1,
//               },
//             ]}
//           >
//             <Text style={styles.finishText}>
//               {isFinishing ? "Opening..." : "Continue"}
//             </Text>

//             {!isFinishing && (
//               <Ionicons name="arrow-forward" size={19} color="#FFFFFF" />
//             )}
//           </Pressable>

//           <Pressable
//             accessibilityRole="button"
//             accessibilityLabel="Skip live rooms"
//             accessibilityState={{
//               disabled: isFinishing,
//             }}
//             disabled={isFinishing}
//             onPress={handleSkip}
//             hitSlop={8}
//             style={({ pressed }) => [
//               styles.skipButton,
//               {
//                 opacity: isFinishing ? 0.4 : pressed ? 0.55 : 1,
//               },
//             ]}
//           >
//             <Text
//               style={[
//                 styles.skipText,
//                 {
//                   color: colors.textSecondary,
//                 },
//               ]}
//             >
//               Skip
//             </Text>
//           </Pressable>
//         </View>
//       </View>
//     </SafeAreaView>
//   );
// }

// const styles = StyleSheet.create({
//   safeArea: {
//     flex: 1,
//   },

//   container: {
//     flex: 1,
//   },

//   /* =========================
//       HEADER
//   ========================= */

//   header: {
//     width: "100%",
//   },

//   backButton: {
//     width: 42,
//     height: 42,
//     alignItems: "flex-start",
//     justifyContent: "center",
//     marginBottom: 4,
//   },

//   progressRow: {
//     width: "100%",
//     flexDirection: "row",
//     alignItems: "center",
//     marginBottom: 16,
//   },

//   progressTrack: {
//     flex: 1,
//     height: 6,
//     borderRadius: 3,
//     overflow: "hidden",
//     marginRight: 10,
//   },

//   progressFill: {
//     width: "100%",
//     height: "100%",
//     borderRadius: 3,
//   },

//   progressText: {
//     fontSize: 11,
//     lineHeight: 15,
//     fontWeight: "700",
//   },

//   title: {
//     fontWeight: "900",
//     lineHeight: 36,
//     letterSpacing: -0.7,
//   },

//   subtitle: {
//     marginTop: 5,
//     fontSize: 14.5,
//     lineHeight: 21,
//     fontWeight: "500",
//   },

//   /* =========================
//       ROOM LIST
//   ========================= */

//   roomScroll: {
//     flex: 1,
//   },

//   roomContent: {
//     paddingBottom: 18,
//   },

//   roomRow: {
//     width: "100%",
//     minHeight: 100,
//     flexDirection: "row",
//     alignItems: "center",
//     marginBottom: 14,
//   },

//   /* =========================
//       ROOM IMAGE
//   ========================= */

//   roomImageWrapper: {
//     width: 92,
//     height: 92,
//     borderRadius: 17,
//     borderWidth: 1,
//     overflow: "hidden",
//     alignItems: "center",
//     justifyContent: "center",
//   },

//   roomImage: {
//     width: "100%",
//     height: "100%",
//   },

//   /* =========================
//       ROOM INFORMATION
//   ========================= */

//   roomInfo: {
//     flex: 1,
//     minWidth: 0,
//     marginLeft: 15,
//   },

//   roomName: {
//     fontSize: 15.5,
//     lineHeight: 21,
//     fontWeight: "800",
//   },

//   roomDescription: {
//     marginTop: 3,
//     fontSize: 13,
//     lineHeight: 19,
//     fontWeight: "500",
//   },

//   /* =========================
//       ROOM META
//   ========================= */

//   roomMeta: {
//     marginTop: 7,
//     flexDirection: "row",
//     alignItems: "center",
//   },

//   liveBadge: {
//     height: 25,
//     paddingHorizontal: 9,
//     borderRadius: 7,
//     flexDirection: "row",
//     alignItems: "center",
//     justifyContent: "center",
//   },

//   liveDot: {
//     width: 5,
//     height: 5,
//     borderRadius: 2.5,
//     backgroundColor: "#FFFFFF",
//     marginRight: 5,
//   },

//   liveText: {
//     color: "#FFFFFF",
//     fontSize: 10.5,
//     lineHeight: 14,
//     fontWeight: "900",
//     letterSpacing: 0.2,
//   },

//   peopleCount: {
//     marginLeft: 9,
//     flexDirection: "row",
//     alignItems: "center",
//   },

//   peopleText: {
//     marginLeft: 4,
//     fontSize: 12.5,
//     lineHeight: 17,
//     fontWeight: "500",
//   },

//   /* =========================
//       EMPTY STATE
//   ========================= */

//   emptyState: {
//     flex: 1,
//     alignItems: "center",
//     justifyContent: "center",
//     paddingHorizontal: 30,
//     paddingVertical: 55,
//   },

//   emptyIcon: {
//     width: 56,
//     height: 56,
//     borderRadius: 18,
//     alignItems: "center",
//     justifyContent: "center",
//   },

//   emptyTitle: {
//     marginTop: 15,
//     fontSize: 17,
//     lineHeight: 22,
//     fontWeight: "800",
//     textAlign: "center",
//   },

//   emptyDescription: {
//     marginTop: 6,
//     maxWidth: 320,
//     fontSize: 12.5,
//     lineHeight: 19,
//     fontWeight: "500",
//     textAlign: "center",
//   },

//   refreshButton: {
//     marginTop: 18,
//     height: 43,
//     paddingHorizontal: 18,
//     borderRadius: 22,
//     flexDirection: "row",
//     alignItems: "center",
//     justifyContent: "center",
//   },

//   refreshText: {
//     marginLeft: 7,
//     color: "#FFFFFF",
//     fontSize: 13,
//     fontWeight: "800",
//   },

//   /* =========================
//       BOTTOM ACTIONS
//   ========================= */

//   bottomSection: {
//     paddingTop: 8,
//     borderTopWidth: StyleSheet.hairlineWidth,
//   },

//   finishButton: {
//     width: "100%",
//     height: 61,
//     borderRadius: 31,
//     flexDirection: "row",
//     alignItems: "center",
//     justifyContent: "center",
//     gap: 8,
//   },

//   finishText: {
//     color: "#FFFFFF",
//     fontSize: 16,
//     fontWeight: "800",
//   },

//   skipButton: {
//     height: 38,
//     marginTop: 2,
//     alignItems: "center",
//     justifyContent: "center",
//   },

//   skipText: {
//     fontSize: 13,
//     lineHeight: 18,
//     fontWeight: "700",
//   },

//   /* =========================
//       LOADING
//   ========================= */

//   loadingState: {
//     flex: 1,
//     alignItems: "center",
//     justifyContent: "center",
//     paddingHorizontal: 30,
//   },

//   loadingTitle: {
//     marginTop: 14,
//     fontSize: 17,
//     lineHeight: 22,
//     fontWeight: "800",
//     textAlign: "center",
//   },

//   loadingDescription: {
//     marginTop: 6,
//     maxWidth: 310,
//     fontSize: 12.5,
//     lineHeight: 19,
//     fontWeight: "500",
//     textAlign: "center",
//   },
// });
