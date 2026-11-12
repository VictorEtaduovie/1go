// import React, { useEffect, useMemo, useState } from "react";
// import {
//   Alert,
//   Keyboard,
//   KeyboardAvoidingView,
//   Platform,
//   Pressable,
//   ScrollView,
//   StyleSheet,
//   Text,
//   TextInput,
//   useColorScheme,
//   useWindowDimensions,
//   View,
// } from "react-native";
// import { SafeAreaView } from "react-native-safe-area-context";
// import { router } from "expo-router";
// import { Ionicons } from "@expo/vector-icons";

// import { themes } from "@/theme/colors";
// import { useAuth } from "@/features/auth/AuthProvider";
// import { supabase } from "@/lib/supabase";

// const electricAzure = themes.electricAzure;

// type AppColors = typeof electricAzure.light;

// type Interest = {
//   id: string;
//   name: string;
//   categoryId: string | null;
//   sortOrder: number;
// };

// type InterestCategory = {
//   id: string;
//   slug: string;
//   title: string;
//   description: string;
//   sortOrder: number;
//   icon: keyof typeof Ionicons.glyphMap;
//   items: Interest[];
// };

// type ConversationGoal = {
//   id: string;
//   slug: string;
//   label: string;
//   icon: keyof typeof Ionicons.glyphMap;
//   sortOrder: number;
// };

// /*
//  * Icons are presentation concerns.
//  * Categories themselves are loaded from Supabase.
//  */
// const categoryIcons: Record<string, keyof typeof Ionicons.glyphMap> = {
//   "conversation-people": "chatbubbles-outline",
//   "music-audio": "musical-notes-outline",
//   "movies-tv-culture": "film-outline",
//   "sports-fitness": "football-outline",
//   "gaming-technology": "game-controller-outline",
//   "creative-expression": "color-palette-outline",
//   "career-business-money": "briefcase-outline",
//   "learning-ideas": "school-outline",
//   "food-travel": "airplane-outline",
//   lifestyle: "sparkles-outline",
//   "culture-faith-life": "globe-outline",
// };

// const MIN_INTERESTS = 3;
// const MAX_CONVERSATION_GOALS = 3;

// type InterestCategorySectionProps = {
//   category: InterestCategory;
//   selected: Set<string>;
//   onToggle: (interest: Interest) => void;
//   colors: AppColors;
//   isDark: boolean;
// };

// function InterestCategorySection({
//   category,
//   selected,
//   onToggle,
//   colors,
//   isDark,
// }: InterestCategorySectionProps) {
//   return (
//     <View style={styles.categorySection}>
//       <View style={styles.categoryHeader}>
//         <View
//           style={[
//             styles.categoryIcon,
//             {
//               backgroundColor: isDark
//                 ? "rgba(6,182,212,0.12)"
//                 : "rgba(6,182,212,0.08)",
//             },
//           ]}
//         >
//           <Ionicons name={category.icon} size={18} color={colors.accent} />
//         </View>

//         <View style={styles.categoryHeaderText}>
//           <Text
//             style={[
//               styles.categoryTitle,
//               {
//                 color: colors.textPrimary,
//               },
//             ]}
//           >
//             {category.title}
//           </Text>

//           {category.description.length > 0 && (
//             <Text
//               style={[
//                 styles.categoryDescription,
//                 {
//                   color: colors.textSecondary,
//                 },
//               ]}
//             >
//               {category.description}
//             </Text>
//           )}
//         </View>
//       </View>

//       <View style={styles.chips}>
//         {category.items.map((item) => {
//           const isSelected = selected.has(item.id);

//           return (
//             <Pressable
//               key={item.id}
//               onPress={() => onToggle(item)}
//               style={({ pressed }) => [
//                 styles.chip,
//                 {
//                   backgroundColor: isSelected ? colors.primary : colors.surface,
//                   borderColor: isSelected ? colors.primary : colors.border,
//                   opacity: pressed ? 0.78 : 1,
//                 },
//               ]}
//             >
//               <Text
//                 style={[
//                   styles.chipText,
//                   {
//                     color: isSelected ? "#FFFFFF" : colors.textPrimary,
//                   },
//                 ]}
//               >
//                 {item.name}
//               </Text>

//               {isSelected && (
//                 <Ionicons
//                   name="checkmark"
//                   size={14}
//                   color="#FFFFFF"
//                   style={styles.chipCheck}
//                 />
//               )}
//             </Pressable>
//           );
//         })}
//       </View>
//     </View>
//   );
// }

// export default function InterestsScreen() {
//   const colorScheme = useColorScheme();
//   const { height } = useWindowDimensions();

//   const colors: AppColors =
//     colorScheme === "dark" ? electricAzure.dark : electricAzure.light;

//   const isDark = colorScheme === "dark";

//   const { session, setOnboardingStep, refreshSession } = useAuth();

//   const [categories, setCategories] = useState<InterestCategory[]>([]);

//   const [goals, setGoals] = useState<ConversationGoal[]>([]);

//   const [selectedInterests, setSelectedInterests] = useState<Set<string>>(
//     new Set(),
//   );

//   const [selectedGoals, setSelectedGoals] = useState<Set<string>>(new Set());

//   const [search, setSearch] = useState("");

//   const [isLoading, setIsLoading] = useState(true);

//   const [isSaving, setIsSaving] = useState(false);

//   const isSmallScreen = height < 700;

//   /*
//    * ============================================================
//    * LOAD DATABASE DATA
//    * ============================================================
//    *
//    * We load:
//    * - active interest categories
//    * - active interests
//    * - active conversation goals
//    *
//    * We also load the user's existing selections so that if the
//    * user resumes onboarding, their previous choices are restored.
//    */

//   useEffect(() => {
//     let mounted = true;

//     const userId = session?.userId;

//     if (!userId) {
//       setIsLoading(false);
//       return;
//     }

//     const loadData = async () => {
//       try {
//         setIsLoading(true);

//         const [
//           categoriesResponse,
//           interestsResponse,
//           goalsResponse,
//           userInterestsResponse,
//           userGoalsResponse,
//         ] = await Promise.all([
//           supabase
//             .from("interest_categories")
//             .select("id, slug, name, description, sort_order")
//             .eq("status", "active")
//             .order("sort_order", {
//               ascending: true,
//             }),

//           supabase
//             .from("interests")
//             .select("id, name, category_id, sort_order")
//             .eq("status", "active")
//             .order("sort_order", {
//               ascending: true,
//             }),

//           supabase
//             .from("conversation_goals")
//             .select("id, slug, label, icon, sort_order")
//             .eq("status", "active")
//             .order("sort_order", {
//               ascending: true,
//             }),

//           supabase
//             .from("user_interests")
//             .select("interest_id")
//             .eq("user_id", userId),

//           supabase
//             .from("user_conversation_goals")
//             .select("goal_id")
//             .eq("user_id", userId),
//         ]);

//         if (categoriesResponse.error) {
//           throw categoriesResponse.error;
//         }

//         if (interestsResponse.error) {
//           throw interestsResponse.error;
//         }

//         if (goalsResponse.error) {
//           throw goalsResponse.error;
//         }

//         if (userInterestsResponse.error) {
//           throw userInterestsResponse.error;
//         }

//         if (userGoalsResponse.error) {
//           throw userGoalsResponse.error;
//         }

//         if (!mounted) {
//           return;
//         }

//         /*
//          * ======================================================
//          * MAP INTERESTS INTO THE APP'S TYPES
//          * ======================================================
//          */

//         const databaseInterests: Interest[] = (
//           interestsResponse.data ?? []
//         ).map((item) => ({
//           id: item.id,
//           name: item.name,
//           categoryId: item.category_id,
//           sortOrder: item.sort_order,
//         }));

//         /*
//          * ======================================================
//          * GROUP INTERESTS UNDER THEIR DATABASE CATEGORY
//          * ======================================================
//          */

//         const groupedCategories: InterestCategory[] = (
//           categoriesResponse.data ?? []
//         ).map((category) => ({
//           id: category.id,
//           slug: category.slug,
//           title: category.name,
//           description: category.description ?? "",
//           sortOrder: category.sort_order,
//           icon: categoryIcons[category.slug] ?? "ellipse-outline",
//           items: databaseInterests
//             .filter((interest) => interest.categoryId === category.id)
//             .sort((a, b) => a.sortOrder - b.sortOrder),
//         }));

//         setCategories(groupedCategories);

//         /*
//          * ======================================================
//          * MAP CONVERSATION GOALS
//          * ======================================================
//          */

//         const databaseGoals: ConversationGoal[] = (
//           goalsResponse.data ?? []
//         ).map((goal) => ({
//           id: goal.id,
//           slug: goal.slug,
//           label: goal.label,
//           icon:
//             typeof goal.icon === "string" && goal.icon in Ionicons.glyphMap
//               ? (goal.icon as keyof typeof Ionicons.glyphMap)
//               : "ellipse-outline",
//           sortOrder: goal.sort_order,
//         }));

//         setGoals(databaseGoals);

//         /*
//          * ======================================================
//          * RESTORE EXISTING USER SELECTIONS
//          * ======================================================
//          */

//         setSelectedInterests(
//           new Set(
//             (userInterestsResponse.data ?? []).map((item) => item.interest_id),
//           ),
//         );

//         setSelectedGoals(
//           new Set((userGoalsResponse.data ?? []).map((item) => item.goal_id)),
//         );
//       } catch (error) {
//         console.error("[1Go Interests] Failed to load interest data:", error);

//         if (mounted) {
//           Alert.alert(
//             "Unable to load interests",
//             "We couldn't load your interests right now. Please try again.",
//           );
//         }
//       } finally {
//         if (mounted) {
//           setIsLoading(false);
//         }
//       }
//     };

//     void loadData();

//     return () => {
//       mounted = false;
//     };
//   }, [session?.userId]);

//   /*
//    * ============================================================
//    * SEARCH
//    * ============================================================
//    */

//   const filteredCategories = useMemo(() => {
//     const query = search.trim().toLowerCase();

//     if (!query) {
//       return categories;
//     }

//     return categories
//       .map((category) => {
//         const categoryMatches =
//           category.title.toLowerCase().includes(query) ||
//           category.description.toLowerCase().includes(query);

//         if (categoryMatches) {
//           return category;
//         }

//         const filteredItems = category.items.filter((item) =>
//           item.name.toLowerCase().includes(query),
//         );

//         if (filteredItems.length === 0) {
//           return null;
//         }

//         return {
//           ...category,
//           items: filteredItems,
//         };
//       })
//       .filter((category): category is InterestCategory => category !== null);
//   }, [categories, search]);

//   /*
//    * ============================================================
//    * INTEREST SELECTION
//    * ============================================================
//    */

//   const toggleInterest = (interest: Interest) => {
//     setSelectedInterests((current) => {
//       const next = new Set(current);

//       if (next.has(interest.id)) {
//         next.delete(interest.id);
//       } else {
//         next.add(interest.id);
//       }

//       return next;
//     });
//   };

//   /*
//    * ============================================================
//    * CONVERSATION GOAL SELECTION
//    * ============================================================
//    */

//   const toggleGoal = (goalId: string) => {
//     setSelectedGoals((current) => {
//       const next = new Set(current);

//       if (next.has(goalId)) {
//         next.delete(goalId);
//         return next;
//       }

//       if (next.size >= MAX_CONVERSATION_GOALS) {
//         return next;
//       }

//       next.add(goalId);

//       return next;
//     });
//   };

//   const canContinue = selectedInterests.size >= MIN_INTERESTS;

//   const remainingInterests = Math.max(
//     0,
//     MIN_INTERESTS - selectedInterests.size,
//   );

//   /*
//    * ============================================================
//    * SAVE EVERYTHING
//    * ============================================================
//    *
//    * IMPORTANT:
//    * This step does NOT complete onboarding.
//    *
//    * The onboarding sequence is:
//    *
//    * identity
//    *     ↓
//    * interests
//    *     ↓
//    * people
//    *     ↓
//    * complete
//    *
//    * Therefore after saving interests we set:
//    *
//    * setOnboardingStep("people")
//    *
//    * and navigate to:
//    *
//    * /(auth)/onboarding/people-organizations
//    */

//   const handleContinue = async () => {
//     if (!canContinue || isSaving) {
//       return;
//     }

//     if (!session?.userId) {
//       Alert.alert(
//         "Session unavailable",
//         "Your account session could not be found. Please return and try again.",
//       );
//       return;
//     }

//     Keyboard.dismiss();

//     setIsSaving(true);

//     try {
//       /*
//        * ------------------------------------------------------
//        * 1. Replace saved interests
//        * ------------------------------------------------------
//        */

//       const { error: deleteInterestsError } = await supabase
//         .from("user_interests")
//         .delete()
//         .eq("user_id", session.userId);

//       if (deleteInterestsError) {
//         throw deleteInterestsError;
//       }

//       const interestRows = Array.from(selectedInterests).map((interestId) => ({
//         user_id: session.userId,
//         interest_id: interestId,
//       }));

//       const { error: insertInterestsError } = await supabase
//         .from("user_interests")
//         .insert(interestRows);

//       if (insertInterestsError) {
//         throw insertInterestsError;
//       }

//       /*
//        * ------------------------------------------------------
//        * 2. Replace conversation goals
//        * ------------------------------------------------------
//        */

//       const { error: deleteGoalsError } = await supabase
//         .from("user_conversation_goals")
//         .delete()
//         .eq("user_id", session.userId);

//       if (deleteGoalsError) {
//         throw deleteGoalsError;
//       }

//       if (selectedGoals.size > 0) {
//         const goalRows = Array.from(selectedGoals).map((goalId) => ({
//           user_id: session.userId,
//           goal_id: goalId,
//         }));

//         const { error: insertGoalsError } = await supabase
//           .from("user_conversation_goals")
//           .insert(goalRows);

//         if (insertGoalsError) {
//           throw insertGoalsError;
//         }
//       }

//       /*
//        * ------------------------------------------------------
//        * 3. Move onboarding to People & Organizations
//        * ------------------------------------------------------
//        */

//       await setOnboardingStep("people");

//       /*
//        * Refresh the auth context so it knows the profile is now
//        * on the "people" onboarding step.
//        */
//       await refreshSession();

//       /*
//        * ------------------------------------------------------
//        * 4. Open People & Organizations onboarding
//        * ------------------------------------------------------
//        */

//       router.replace("/(auth)/onboarding/people-organizations");
//     } catch (error) {
//       console.error("[1Go Interests] Failed to save onboarding:", error);

//       Alert.alert(
//         "Unable to continue",
//         error instanceof Error
//           ? error.message
//           : "We couldn't save your interests. Please try again.",
//       );
//     } finally {
//       setIsSaving(false);
//     }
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
//           <Ionicons name="sparkles-outline" size={28} color={colors.primary} />

//           <Text
//             style={[
//               styles.loadingTitle,
//               {
//                 color: colors.textPrimary,
//               },
//             ]}
//           >
//             Personalizing 1Go
//           </Text>

//           <Text
//             style={[
//               styles.loadingDescription,
//               {
//                 color: colors.textSecondary,
//               },
//             ]}
//           >
//             Loading your interests…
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
//     >
//       <KeyboardAvoidingView
//         style={styles.keyboard}
//         behavior={Platform.OS === "ios" ? "padding" : "height"}
//       >
//         {/* =====================================================
//             HEADER
//         ===================================================== */}

//         <View
//           style={[
//             styles.header,
//             {
//               backgroundColor: colors.background,
//               borderBottomColor: colors.divider,
//             },
//           ]}
//         >
//           <Pressable
//             onPress={() => router.back()}
//             hitSlop={10}
//             style={styles.backButton}
//           >
//             <Ionicons
//               name="chevron-back"
//               size={25}
//               color={colors.textSecondary}
//             />
//           </Pressable>

//           <Text
//             style={[
//               styles.headerTitle,
//               {
//                 color: colors.textPrimary,
//               },
//             ]}
//           >
//             Personalize Your 1Go
//           </Text>

//           <View style={styles.headerSpacer} />
//         </View>

//         {/* =====================================================
//             MAIN SCROLL
//         ===================================================== */}

//         <ScrollView
//           keyboardShouldPersistTaps="handled"
//           keyboardDismissMode={
//             Platform.OS === "ios" ? "interactive" : "on-drag"
//           }
//           showsVerticalScrollIndicator={false}
//           contentContainerStyle={[
//             styles.scrollContent,
//             {
//               paddingBottom: isSmallScreen ? 20 : 28,
//             },
//           ]}
//         >
//           {/* =================================================
//               PROGRESS
//           ================================================= */}

//           <View style={styles.progressSection}>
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
//                     width: "66.6667%",
//                     backgroundColor: colors.primary,
//                   },
//                 ]}
//               />
//             </View>

//             <View style={styles.progressLabels}>
//               <Text
//                 style={[
//                   styles.progressText,
//                   {
//                     color: colors.textSecondary,
//                   },
//                 ]}
//               >
//                 Step 2 of 3
//               </Text>

//               <Text
//                 style={[
//                   styles.progressText,
//                   {
//                     color: colors.primary,
//                   },
//                 ]}
//               >
//                 67%
//               </Text>
//             </View>
//           </View>

//           {/* =================================================
//               INTRO
//           ================================================= */}

//           <View style={styles.intro}>
//             <Text
//               style={[
//                 styles.eyebrow,
//                 {
//                   color: colors.primary,
//                 },
//               ]}
//             >
//               PERSONALIZE YOUR 1GO
//             </Text>

//             <Text
//               style={[
//                 styles.title,
//                 {
//                   color: colors.textPrimary,
//                 },
//               ]}
//             >
//               What are you into?
//             </Text>

//             <Text
//               style={[
//                 styles.description,
//                 {
//                   color: colors.textSecondary,
//                 },
//               ]}
//             >
//               Pick the things you enjoy so 1Go can help surface relevant
//               conversations, rooms and people.
//             </Text>
//           </View>

//           {/* =================================================
//               SEARCH
//           ================================================= */}

//           <View
//             style={[
//               styles.searchBox,
//               {
//                 backgroundColor: colors.surface,
//                 borderColor: colors.border,
//               },
//             ]}
//           >
//             <Ionicons
//               name="search-outline"
//               size={18}
//               color={colors.textSecondary}
//             />

//             <TextInput
//               value={search}
//               onChangeText={setSearch}
//               placeholder="Search interests"
//               placeholderTextColor={colors.disabledText}
//               autoCorrect={false}
//               autoCapitalize="none"
//               returnKeyType="search"
//               style={[
//                 styles.searchInput,
//                 {
//                   color: colors.textPrimary,
//                 },
//               ]}
//             />

//             {search.length > 0 && (
//               <Pressable
//                 onPress={() => setSearch("")}
//                 hitSlop={8}
//                 style={styles.searchClear}
//               >
//                 <Ionicons
//                   name="close-circle"
//                   size={18}
//                   color={colors.textSecondary}
//                 />
//               </Pressable>
//             )}
//           </View>

//           {/* =================================================
//               CONVERSATION GOALS
//           ================================================= */}

//           {!search && (
//             <View
//               style={[
//                 styles.goalsCard,
//                 {
//                   backgroundColor: colors.surface,
//                   borderColor: colors.border,
//                 },
//               ]}
//             >
//               <View style={styles.goalsHeader}>
//                 <View style={styles.goalsTitleRow}>
//                   <Text
//                     style={[
//                       styles.goalsTitle,
//                       {
//                         color: colors.textPrimary,
//                       },
//                     ]}
//                   >
//                     What brings you here?
//                   </Text>

//                   <Text
//                     style={[
//                       styles.goalsOptional,
//                       {
//                         color: colors.textSecondary,
//                       },
//                     ]}
//                   >
//                     Optional
//                   </Text>
//                 </View>

//                 <Text
//                   style={[
//                     styles.goalsDescription,
//                     {
//                       color: colors.textSecondary,
//                     },
//                   ]}
//                 >
//                   Choose up to 3.
//                 </Text>
//               </View>

//               <View style={styles.goalGrid}>
//                 {goals.map((goal) => {
//                   const isSelected = selectedGoals.has(goal.id);

//                   return (
//                     <Pressable
//                       key={goal.id}
//                       onPress={() => toggleGoal(goal.id)}
//                       style={({ pressed }) => [
//                         styles.goalCard,
//                         {
//                           backgroundColor: isSelected
//                             ? isDark
//                               ? "rgba(37,99,235,0.14)"
//                               : "rgba(37,99,235,0.07)"
//                             : colors.inputBackground,
//                           borderColor: isSelected
//                             ? colors.primary
//                             : colors.border,
//                           opacity: pressed ? 0.75 : 1,
//                         },
//                       ]}
//                     >
//                       <View
//                         style={[
//                           styles.goalIcon,
//                           {
//                             backgroundColor: isSelected
//                               ? colors.primary
//                               : colors.disabledBackground,
//                           },
//                         ]}
//                       >
//                         <Ionicons
//                           name={goal.icon}
//                           size={16}
//                           color={isSelected ? "#FFFFFF" : colors.textSecondary}
//                         />
//                       </View>

//                       <Text
//                         numberOfLines={2}
//                         style={[
//                           styles.goalText,
//                           {
//                             color: colors.textPrimary,
//                           },
//                         ]}
//                       >
//                         {goal.label}
//                       </Text>

//                       {isSelected && (
//                         <View
//                           style={[
//                             styles.goalCheck,
//                             {
//                               backgroundColor: colors.primary,
//                             },
//                           ]}
//                         >
//                           <Ionicons
//                             name="checkmark"
//                             size={11}
//                             color="#FFFFFF"
//                           />
//                         </View>
//                       )}
//                     </Pressable>
//                   );
//                 })}
//               </View>
//             </View>
//           )}

//           {/* =================================================
//               SELECTION STATUS
//           ================================================= */}

//           <View style={styles.selectionStatus}>
//             <View style={styles.selectionTextArea}>
//               <Text
//                 style={[
//                   styles.selectionTitle,
//                   {
//                     color: colors.textPrimary,
//                   },
//                 ]}
//               >
//                 Your interests
//               </Text>

//               <Text
//                 style={[
//                   styles.selectionSubtitle,
//                   {
//                     color: colors.textSecondary,
//                   },
//                 ]}
//               >
//                 Pick at least {MIN_INTERESTS} to continue.
//               </Text>
//             </View>

//             <View
//               style={[
//                 styles.selectionBadge,
//                 {
//                   backgroundColor: canContinue
//                     ? isDark
//                       ? "rgba(37,99,235,0.14)"
//                       : "rgba(37,99,235,0.09)"
//                     : colors.disabledBackground,
//                 },
//               ]}
//             >
//               <Text
//                 style={[
//                   styles.selectionCount,
//                   {
//                     color: canContinue ? colors.primary : colors.textSecondary,
//                   },
//                 ]}
//               >
//                 {selectedInterests.size}
//               </Text>
//             </View>
//           </View>

//           {/* =================================================
//               INTEREST CATEGORIES
//           ================================================= */}

//           {filteredCategories.length > 0 ? (
//             filteredCategories.map((category) => (
//               <InterestCategorySection
//                 key={category.id}
//                 category={category}
//                 selected={selectedInterests}
//                 onToggle={toggleInterest}
//                 colors={colors}
//                 isDark={isDark}
//               />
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
//                   name="search-outline"
//                   size={22}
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
//                 No interests found
//               </Text>

//               <Text
//                 style={[
//                   styles.emptyDescription,
//                   {
//                     color: colors.textSecondary,
//                   },
//                 ]}
//               >
//                 Try a different word or browse the categories.
//               </Text>
//             </View>
//           )}
//         </ScrollView>

//         {/* =====================================================
//             FOOTER
//         ===================================================== */}

//         <View
//           style={[
//             styles.footer,
//             {
//               backgroundColor: colors.background,
//               borderTopColor: colors.divider,
//             },
//           ]}
//         >
//           <View style={styles.footerMeta}>
//             <Text
//               style={[
//                 styles.footerCount,
//                 {
//                   color: colors.textPrimary,
//                 },
//               ]}
//             >
//               {selectedInterests.size} selected
//             </Text>

//             <Text
//               style={[
//                 styles.footerHint,
//                 {
//                   color: canContinue ? colors.online : colors.textSecondary,
//                 },
//               ]}
//             >
//               {canContinue
//                 ? "You're ready"
//                 : `Choose ${remainingInterests} more`}
//             </Text>
//           </View>

//           <Pressable
//             onPress={handleContinue}
//             disabled={!canContinue || isSaving}
//             style={({ pressed }) => [
//               styles.continueButton,
//               {
//                 backgroundColor:
//                   canContinue && !isSaving
//                     ? colors.primary
//                     : colors.disabledBackground,
//                 opacity: pressed && canContinue && !isSaving ? 0.9 : 1,
//               },
//             ]}
//           >
//             <Text
//               style={[
//                 styles.continueText,
//                 {
//                   color:
//                     canContinue && !isSaving ? "#FFFFFF" : colors.disabledText,
//                 },
//               ]}
//             >
//               {isSaving ? "Saving..." : "Continue"}
//             </Text>

//             {!isSaving && (
//               <View
//                 style={[
//                   styles.continueIcon,
//                   {
//                     backgroundColor: canContinue
//                       ? "rgba(255,255,255,0.15)"
//                       : isDark
//                         ? "rgba(255,255,255,0.04)"
//                         : "rgba(15,23,42,0.04)",
//                   },
//                 ]}
//               >
//                 <Ionicons
//                   name="arrow-forward"
//                   size={17}
//                   color={canContinue ? "#FFFFFF" : colors.disabledText}
//                 />
//               </View>
//             )}
//           </Pressable>
//         </View>
//       </KeyboardAvoidingView>
//     </SafeAreaView>
//   );
// }

// const styles = StyleSheet.create({
//   safeArea: {
//     flex: 1,
//   },

//   keyboard: {
//     flex: 1,
//   },

//   /* =========================
//       HEADER
//   ========================= */

//   header: {
//     minHeight: 62,
//     paddingHorizontal: 18,
//     flexDirection: "row",
//     alignItems: "center",
//     justifyContent: "space-between",
//     borderBottomWidth: StyleSheet.hairlineWidth,
//   },

//   backButton: {
//     width: 42,
//     height: 42,
//     alignItems: "center",
//     justifyContent: "center",
//   },

//   headerTitle: {
//     flex: 1,
//     textAlign: "center",
//     fontSize: 17,
//     lineHeight: 22,
//     fontWeight: "800",
//   },

//   headerSpacer: {
//     width: 42,
//     height: 42,
//   },

//   /* =========================
//       SCROLL
//   ========================= */

//   scrollContent: {
//     paddingHorizontal: 24,
//     paddingTop: 18,
//   },

//   /* =========================
//       PROGRESS
//   ========================= */

//   progressSection: {
//     width: "100%",
//   },

//   progressTrack: {
//     width: "100%",
//     height: 7,
//     borderRadius: 4,
//     overflow: "hidden",
//   },

//   progressFill: {
//     width: "66.6667%",
//     height: "100%",
//     borderRadius: 4,
//   },

//   progressLabels: {
//     marginTop: 8,
//     flexDirection: "row",
//     justifyContent: "space-between",
//     alignItems: "center",
//   },

//   progressText: {
//     fontSize: 11.5,
//     lineHeight: 16,
//     fontWeight: "600",
//   },

//   /* =========================
//       INTRO
//   ========================= */

//   intro: {
//     marginTop: 28,
//     paddingBottom: 19,
//   },

//   eyebrow: {
//     fontSize: 10,
//     lineHeight: 15,
//     fontWeight: "800",
//     letterSpacing: 1.5,
//   },

//   title: {
//     marginTop: 8,
//     fontSize: 29,
//     lineHeight: 36,
//     fontWeight: "900",
//     letterSpacing: -1,
//   },

//   description: {
//     marginTop: 7,
//     maxWidth: 355,
//     fontSize: 14,
//     lineHeight: 21,
//     fontWeight: "500",
//   },

//   /* =========================
//       SEARCH
//   ========================= */

//   searchBox: {
//     height: 50,
//     borderRadius: 14,
//     borderWidth: 1,
//     paddingHorizontal: 14,
//     flexDirection: "row",
//     alignItems: "center",
//   },

//   searchInput: {
//     flex: 1,
//     height: 48,
//     marginLeft: 9,
//     paddingVertical: 0,
//     fontSize: 14.5,
//     fontWeight: "500",
//   },

//   searchClear: {
//     width: 28,
//     height: 28,
//     alignItems: "center",
//     justifyContent: "center",
//   },

//   /* =========================
//       GOALS
//   ========================= */

//   goalsCard: {
//     marginTop: 17,
//     borderWidth: 1,
//     borderRadius: 17,
//     padding: 13,
//   },

//   goalsHeader: {
//     marginBottom: 11,
//   },

//   goalsTitleRow: {
//     flexDirection: "row",
//     alignItems: "center",
//     justifyContent: "space-between",
//   },

//   goalsTitle: {
//     fontSize: 14.5,
//     lineHeight: 19,
//     fontWeight: "800",
//   },

//   goalsOptional: {
//     fontSize: 10,
//     fontWeight: "600",
//   },

//   goalsDescription: {
//     marginTop: 2,
//     fontSize: 10.5,
//     lineHeight: 15,
//   },

//   goalGrid: {
//     flexDirection: "row",
//     flexWrap: "wrap",
//     justifyContent: "space-between",
//   },

//   goalCard: {
//     width: "48.3%",
//     minHeight: 44,
//     borderRadius: 11,
//     borderWidth: 1,
//     paddingHorizontal: 8,
//     flexDirection: "row",
//     alignItems: "center",
//     marginBottom: 7,
//   },

//   goalIcon: {
//     width: 27,
//     height: 27,
//     borderRadius: 9,
//     alignItems: "center",
//     justifyContent: "center",
//     marginRight: 7,
//   },

//   goalText: {
//     flex: 1,
//     fontSize: 11,
//     lineHeight: 14,
//     fontWeight: "600",
//   },

//   goalCheck: {
//     width: 17,
//     height: 17,
//     borderRadius: 8.5,
//     alignItems: "center",
//     justifyContent: "center",
//     marginLeft: 4,
//   },

//   /* =========================
//       SELECTION
//   ========================= */

//   selectionStatus: {
//     marginTop: 23,
//     marginBottom: 7,
//     flexDirection: "row",
//     alignItems: "center",
//     justifyContent: "space-between",
//   },

//   selectionTextArea: {
//     flex: 1,
//   },

//   selectionTitle: {
//     fontSize: 17,
//     lineHeight: 21,
//     fontWeight: "800",
//     letterSpacing: -0.2,
//   },

//   selectionSubtitle: {
//     marginTop: 2,
//     fontSize: 11,
//     lineHeight: 16,
//     fontWeight: "500",
//   },

//   selectionBadge: {
//     width: 34,
//     height: 34,
//     borderRadius: 17,
//     alignItems: "center",
//     justifyContent: "center",
//   },

//   selectionCount: {
//     fontSize: 13,
//     fontWeight: "800",
//   },

//   /* =========================
//       CATEGORIES
//   ========================= */

//   categorySection: {
//     marginTop: 23,
//   },

//   categoryHeader: {
//     flexDirection: "row",
//     alignItems: "center",
//     marginBottom: 12,
//   },

//   categoryIcon: {
//     width: 38,
//     height: 38,
//     borderRadius: 12,
//     alignItems: "center",
//     justifyContent: "center",
//     marginRight: 10,
//   },

//   categoryHeaderText: {
//     flex: 1,
//   },

//   categoryTitle: {
//     fontSize: 15,
//     lineHeight: 19,
//     fontWeight: "700",
//     letterSpacing: -0.15,
//   },

//   categoryDescription: {
//     marginTop: 2,
//     fontSize: 10.5,
//     lineHeight: 15,
//     fontWeight: "500",
//   },

//   chips: {
//     flexDirection: "row",
//     flexWrap: "wrap",
//   },

//   chip: {
//     minHeight: 38,
//     borderRadius: 11,
//     borderWidth: 1,
//     paddingHorizontal: 13,
//     flexDirection: "row",
//     alignItems: "center",
//     justifyContent: "center",
//     marginRight: 8,
//     marginBottom: 8,
//   },

//   chipText: {
//     fontSize: 12,
//     lineHeight: 16,
//     fontWeight: "600",
//   },

//   chipCheck: {
//     marginLeft: 5,
//   },

//   /* =========================
//       EMPTY
//   ========================= */

//   emptyState: {
//     alignItems: "center",
//     paddingVertical: 65,
//     paddingHorizontal: 30,
//   },

//   emptyIcon: {
//     width: 50,
//     height: 50,
//     borderRadius: 16,
//     alignItems: "center",
//     justifyContent: "center",
//   },

//   emptyTitle: {
//     marginTop: 14,
//     fontSize: 16,
//     fontWeight: "700",
//   },

//   emptyDescription: {
//     marginTop: 5,
//     textAlign: "center",
//     fontSize: 12,
//     lineHeight: 18,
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
//     fontWeight: "800",
//   },

//   loadingDescription: {
//     marginTop: 5,
//     fontSize: 12.5,
//   },

//   /* =========================
//       FOOTER
//   ========================= */

//   footer: {
//     minHeight: 72,
//     paddingHorizontal: 18,
//     paddingTop: 9,
//     paddingBottom: 9,
//     borderTopWidth: StyleSheet.hairlineWidth,
//     flexDirection: "row",
//     alignItems: "center",
//   },

//   footerMeta: {
//     flex: 1,
//   },

//   footerCount: {
//     fontSize: 12,
//     lineHeight: 16,
//     fontWeight: "700",
//   },

//   footerHint: {
//     marginTop: 2,
//     fontSize: 10,
//     lineHeight: 15,
//     fontWeight: "600",
//   },

//   continueButton: {
//     width: 128,
//     height: 50,
//     borderRadius: 25,
//     paddingLeft: 18,
//     paddingRight: 7,
//     flexDirection: "row",
//     alignItems: "center",
//     justifyContent: "space-between",
//   },

//   continueText: {
//     fontSize: 14.5,
//     fontWeight: "800",
//   },

//   continueIcon: {
//     width: 36,
//     height: 36,
//     borderRadius: 18,
//     alignItems: "center",
//     justifyContent: "center",
//   },
// });
