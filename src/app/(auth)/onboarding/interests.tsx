import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { themes, type ThemeColors } from "@/theme/colors";
import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";

const electricAzure = themes.electricAzure;
const MIN_INTERESTS = 3;
const MAX_CONVERSATION_GOALS = 3;

type Row = Record<string, unknown>;
type Interest = {
  id: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  sortOrder: number;
};
type InterestCategory = {
  id: string;
  title: string;
  description: string;
  icon: keyof typeof Ionicons.glyphMap;
  sortOrder: number;
  items: Interest[];
};
type ConversationGoal = {
  id: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
};

const conversationGoals: ConversationGoal[] = [
  { id: "meet-people", label: "Meet people", icon: "people-outline" },
  { id: "make-friends", label: "Make friends", icon: "heart-outline" },
  {
    id: "casual-chat",
    label: "Casual chat",
    icon: "chatbubble-ellipses-outline",
  },
  { id: "deep-talks", label: "Deep conversations", icon: "sparkles-outline" },
  { id: "networking", label: "Networking", icon: "briefcase-outline" },
  { id: "share-learn", label: "Share & learn", icon: "bulb-outline" },
];

function textValue(row: Row, keys: string[]): string | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function numberValue(row: Row, keys: string[], fallback = 9999): number {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (
      typeof value === "string" &&
      value.trim() &&
      Number.isFinite(Number(value))
    ) {
      return Number(value);
    }
  }
  return fallback;
}

function iconForCategory(value: string): keyof typeof Ionicons.glyphMap {
  const title = value.toLowerCase();
  if (/music|audio/.test(title)) return "musical-notes-outline";
  if (/movie|film|tv|culture|entertainment/.test(title)) return "film-outline";
  if (/sport|fitness/.test(title)) return "football-outline";
  if (/gaming|technology|tech/.test(title)) return "game-controller-outline";
  if (/creative|expression|art/.test(title)) return "color-palette-outline";
  if (/business|career|money/.test(title)) return "briefcase-outline";
  if (/learn|idea|education|science/.test(title)) return "school-outline";
  if (/food|travel|nature/.test(title)) return "airplane-outline";
  if (/lifestyle|wellness/.test(title)) return "sparkles-outline";
  if (/faith|people|conversation|social/.test(title))
    return "chatbubbles-outline";
  return "globe-outline";
}

function buildCategories(
  categoryRows: Row[],
  interestRows: Row[],
): InterestCategory[] {
  const categories = categoryRows
    .map((row) => ({
      id: String(row.id ?? textValue(row, ["slug", "name"]) ?? ""),
      title: textValue(row, ["name", "title", "label"]) ?? "Interests",
      description:
        textValue(row, ["description", "summary"]) ??
        "Topics you enjoy discussing.",
      icon: iconForCategory(textValue(row, ["name", "title", "slug"]) ?? ""),
      sortOrder: numberValue(row, ["sort_order", "position", "display_order"]),
    }))
    .filter((category) => category.id && category.title);

  const normalizedInterests: Interest[] = interestRows
    .map((row) => ({
      id: String(row.id ?? ""),
      name: textValue(row, ["name", "title", "label"]) ?? "",
      categoryId:
        textValue(row, [
          "category_id",
          "interest_category_id",
          "interest_category",
        ]) ?? null,
      categoryName:
        textValue(row, [
          "category_name",
          "category",
          "category_title",
          "category_slug",
        ]) ?? null,
      sortOrder: numberValue(row, ["sort_order", "position", "display_order"]),
    }))
    .filter((interest) => interest.id && interest.name);

  const grouped = new Map<string, InterestCategory>();
  for (const category of categories) {
    grouped.set(category.id, { ...category, items: [] });
  }

  const otherCategory: InterestCategory = {
    id: "other-interests",
    title: "More interests",
    description: "More topics to help personalize your conversations.",
    icon: "globe-outline",
    items: [],
    sortOrder: 10000,
  } as InterestCategory;

  for (const interest of normalizedInterests) {
    const category =
      (interest.categoryId ? grouped.get(interest.categoryId) : undefined) ??
      (interest.categoryName
        ? [...grouped.values()].find(
            (candidate) =>
              candidate.title.toLowerCase() ===
                interest.categoryName?.toLowerCase() ||
              candidate.id.toLowerCase() ===
                interest.categoryName?.toLowerCase(),
          )
        : undefined);
    if (category) category.items.push(interest);
    else otherCategory.items.push(interest);
  }

  const result = [
    ...grouped.values(),
    ...(otherCategory.items.length ? [otherCategory] : []),
  ]
    .filter((category) => category.items.length > 0)
    .map((category) => ({
      ...category,
      items: category.items.sort(
        (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
      ),
    }));

  return result.sort(
    (a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title),
  );
}

function InterestCategorySection({
  category,
  selected,
  onToggle,
  colors,
  isDark,
}: {
  category: InterestCategory;
  selected: Set<string>;
  onToggle: (interestId: string) => void;
  colors: ThemeColors;
  isDark: boolean;
}) {
  return (
    <View style={styles.categorySection}>
      <View style={styles.categoryHeader}>
        <View
          style={[
            styles.categoryIcon,
            {
              backgroundColor: isDark
                ? "rgba(6,182,212,0.12)"
                : "rgba(6,182,212,0.08)",
            },
          ]}
        >
          <Ionicons name={category.icon} size={18} color={colors.accent} />
        </View>
        <View style={styles.categoryHeaderText}>
          <Text style={[styles.categoryTitle, { color: colors.textPrimary }]}>
            {category.title}
          </Text>
          <Text
            style={[
              styles.categoryDescription,
              { color: colors.textSecondary },
            ]}
          >
            {category.description}
          </Text>
        </View>
      </View>
      <View style={styles.chips}>
        {category.items.map((item) => {
          const isSelected = selected.has(item.id);
          return (
            <Pressable
              key={item.id}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected }}
              onPress={() => onToggle(item.id)}
              style={({ pressed }) => [
                styles.chip,
                {
                  backgroundColor: isSelected ? colors.primary : colors.surface,
                  borderColor: isSelected ? colors.primary : colors.border,
                  opacity: pressed ? 0.78 : 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  { color: isSelected ? "#FFFFFF" : colors.textPrimary },
                ]}
              >
                {item.name}
              </Text>
              {isSelected ? (
                <Ionicons
                  name="checkmark"
                  size={14}
                  color="#FFFFFF"
                  style={styles.chipCheck}
                />
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function InterestsScreen() {
  const colorScheme = useColorScheme();
  const { height } = useWindowDimensions();
  const colors: ThemeColors =
    colorScheme === "dark" ? electricAzure.dark : electricAzure.light;
  const isDark = colorScheme === "dark";
  const { completeOnboarding } = useAuth();
  const [categories, setCategories] = useState<InterestCategory[]>([]);
  const [selectedInterests, setSelectedInterests] = useState<Set<string>>(
    new Set(),
  );
  const [selectedGoals, setSelectedGoals] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const isSmallScreen = height < 700;

  const loadInterests = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [categoryResult, interestResult, authResult] = await Promise.all([
        (supabase as any)
          .from("interest_categories")
          .select("*")
          .eq("status", "active"),
        (supabase as any).from("interests").select("*").eq("status", "active"),
        supabase.auth.getUser(),
      ]);
      if (interestResult.error) throw interestResult.error;
      const categoryRows = (categoryResult.data ?? []) as Row[];
      const interestRows = (interestResult.data ?? []) as Row[];
      const nextCategories = buildCategories(categoryRows, interestRows);
      setCategories(nextCategories);

      const userId = authResult.data.user?.id;
      if (authResult.error) throw authResult.error;
      if (userId) {
        const { data: selectedRows, error: selectedError } = await (
          supabase as any
        )
          .from("user_interests")
          .select("interest_id")
          .eq("user_id", userId);
        if (selectedError) throw selectedError;
        setSelectedInterests(
          new Set(
            (selectedRows ?? [])
              .map((row: Row) => String(row.interest_id))
              .filter(Boolean),
          ),
        );
      }
    } catch (error: any) {
      console.error("[1Go Interests] Could not load shared interests:", error);
      setLoadError(
        error?.message || "Interests could not be loaded. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInterests();
  }, [loadInterests]);

  const filteredCategories = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return categories;
    return categories
      .map((category) => {
        const categoryMatches =
          category.title.toLowerCase().includes(query) ||
          category.description.toLowerCase().includes(query);
        if (categoryMatches) return category;
        return {
          ...category,
          items: category.items.filter((item) =>
            item.name.toLowerCase().includes(query),
          ),
        };
      })
      .filter((category) => category.items.length > 0);
  }, [categories, search]);

  const toggleInterest = useCallback((interestId: string) => {
    setSelectedInterests((current) => {
      const next = new Set(current);
      if (next.has(interestId)) next.delete(interestId);
      else next.add(interestId);
      return next;
    });
  }, []);

  const toggleGoal = useCallback((goalId: string) => {
    setSelectedGoals((current) => {
      const next = new Set(current);
      if (next.has(goalId)) next.delete(goalId);
      else if (next.size < MAX_CONVERSATION_GOALS) next.add(goalId);
      return next;
    });
  }, []);

  const canContinue = selectedInterests.size >= MIN_INTERESTS;
  const remainingInterests = Math.max(
    0,
    MIN_INTERESTS - selectedInterests.size,
  );

  const handleContinue = useCallback(async () => {
    if (!canContinue || saving) return;
    Keyboard.dismiss();
    setSaving(true);
    try {
      const { data: authData, error: authError } =
        await supabase.auth.getUser();
      if (authError) throw authError;
      const userId = authData.user?.id;
      if (!userId)
        throw new Error("You must be signed in to save your interests.");

      const { data: existingRows, error: existingError } = await (
        supabase as any
      )
        .from("user_interests")
        .select("interest_id")
        .eq("user_id", userId);
      if (existingError) throw existingError;

      const existingIds = new Set<string>(
        (existingRows ?? []).map((row: Row) => String(row.interest_id)),
      );
      const selectedIds = Array.from(selectedInterests);
      const newIds = selectedIds.filter((id) => !existingIds.has(id));
      const removedIds = Array.from(existingIds).filter(
        (id) => !selectedInterests.has(id),
      );

      // Insert before deleting removed choices so a temporary insert failure
      // never wipes the user's existing interests.
      if (newIds.length) {
        const { error } = await (supabase as any)
          .from("user_interests")
          .insert(
            newIds.map((interest_id) => ({ user_id: userId, interest_id })),
          );
        if (error) throw error;
      }
      if (removedIds.length) {
        const { error } = await (supabase as any)
          .from("user_interests")
          .delete()
          .eq("user_id", userId)
          .in("interest_id", removedIds);
        if (error) throw error;
      }

      // Goals remain optional UI preferences; interest IDs are persisted as
      // the canonical recommendation data source shared across Discover/rooms.
      await completeOnboarding();
      router.replace("/(auth)/onboarding/people-organizations");
    } catch (error: any) {
      console.error(
        "[1Go Interests] Could not save selected interests:",
        error,
      );
      Alert.alert(
        "Could not save interests",
        error?.message || "Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }, [canContinue, completeOnboarding, saving, selectedInterests]);

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <KeyboardAvoidingView
        style={styles.keyboard}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View
          style={[
            styles.header,
            {
              backgroundColor: colors.background,
              borderBottomColor: colors.divider,
            },
          ]}
        >
          <Pressable
            onPress={() => router.back()}
            hitSlop={10}
            style={styles.backButton}
          >
            <Ionicons
              name="chevron-back"
              size={25}
              color={colors.textSecondary}
            />
          </Pressable>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
            Create Your 1Go Identity
          </Text>
          <View style={styles.headerSpacer} />
        </View>

        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={
            Platform.OS === "ios" ? "interactive" : "on-drag"
          }
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: isSmallScreen ? 20 : 28 },
          ]}
        >
          <View style={styles.progressSection}>
            <View
              style={[
                styles.progressTrack,
                { backgroundColor: isDark ? "#25304A" : "#DCE3EF" },
              ]}
            >
              <View
                style={[
                  styles.progressFill,
                  { backgroundColor: colors.primary, width: "100%" },
                ]}
              />
            </View>
            <View style={styles.progressLabels}>
              <Text
                style={[styles.progressText, { color: colors.textSecondary }]}
              >
                Step 2 of 2
              </Text>
              <Text style={[styles.progressText, { color: colors.primary }]}>
                100%
              </Text>
            </View>
          </View>

          <View style={styles.intro}>
            <Text style={[styles.eyebrow, { color: colors.primary }]}>
              PERSONALIZE YOUR 1GO
            </Text>
            <Text style={[styles.title, { color: colors.textPrimary }]}>
              What are you into?
            </Text>
            <Text style={[styles.description, { color: colors.textSecondary }]}>
              Pick the things you enjoy so 1Go can help surface relevant
              conversations, rooms and people.
            </Text>
          </View>

          <View
            style={[
              styles.searchBox,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Ionicons
              name="search-outline"
              size={18}
              color={colors.textSecondary}
            />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search interests"
              placeholderTextColor={colors.disabledText}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              style={[styles.searchInput, { color: colors.textPrimary }]}
            />
            {search.length > 0 ? (
              <Pressable
                onPress={() => setSearch("")}
                hitSlop={8}
                style={styles.searchClear}
              >
                <Ionicons
                  name="close-circle"
                  size={18}
                  color={colors.textSecondary}
                />
              </Pressable>
            ) : null}
          </View>

          {!search ? (
            <View
              style={[
                styles.goalsCard,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <View style={styles.goalsHeader}>
                <View style={styles.goalsTitleRow}>
                  <Text
                    style={[styles.goalsTitle, { color: colors.textPrimary }]}
                  >
                    What brings you here?
                  </Text>
                  <Text
                    style={[
                      styles.goalsOptional,
                      { color: colors.textSecondary },
                    ]}
                  >
                    Optional
                  </Text>
                </View>
                <Text
                  style={[
                    styles.goalsDescription,
                    { color: colors.textSecondary },
                  ]}
                >
                  Choose up to 3.
                </Text>
              </View>
              <View style={styles.goalGrid}>
                {conversationGoals.map((goal) => {
                  const isSelected = selectedGoals.has(goal.id);
                  return (
                    <Pressable
                      key={goal.id}
                      onPress={() => toggleGoal(goal.id)}
                      style={({ pressed }) => [
                        styles.goalCard,
                        {
                          backgroundColor: isSelected
                            ? isDark
                              ? "rgba(37,99,235,0.14)"
                              : "rgba(37,99,235,0.07)"
                            : colors.inputBackground,
                          borderColor: isSelected
                            ? colors.primary
                            : colors.border,
                          opacity: pressed ? 0.75 : 1,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.goalIcon,
                          {
                            backgroundColor: isSelected
                              ? colors.primary
                              : colors.disabledBackground,
                          },
                        ]}
                      >
                        <Ionicons
                          name={goal.icon}
                          size={16}
                          color={isSelected ? "#FFFFFF" : colors.textSecondary}
                        />
                      </View>
                      <Text
                        numberOfLines={2}
                        style={[styles.goalText, { color: colors.textPrimary }]}
                      >
                        {goal.label}
                      </Text>
                      {isSelected ? (
                        <View
                          style={[
                            styles.goalCheck,
                            { backgroundColor: colors.primary },
                          ]}
                        >
                          <Ionicons
                            name="checkmark"
                            size={11}
                            color="#FFFFFF"
                          />
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          <View style={styles.selectionStatus}>
            <View style={styles.selectionTextArea}>
              <Text
                style={[styles.selectionTitle, { color: colors.textPrimary }]}
              >
                Your interests
              </Text>
              <Text
                style={[
                  styles.selectionSubtitle,
                  { color: colors.textSecondary },
                ]}
              >
                Pick at least {MIN_INTERESTS} to continue.
              </Text>
            </View>
            <View
              style={[
                styles.selectionBadge,
                {
                  backgroundColor: canContinue
                    ? isDark
                      ? "rgba(37,99,235,0.14)"
                      : "rgba(37,99,235,0.09)"
                    : colors.disabledBackground,
                },
              ]}
            >
              <Text
                style={[
                  styles.selectionCount,
                  {
                    color: canContinue ? colors.primary : colors.textSecondary,
                  },
                ]}
              >
                {selectedInterests.size}
              </Text>
            </View>
          </View>

          {loading ? (
            <View style={styles.loadingState}>
              <ActivityIndicator color={colors.primary} />
              <Text
                style={[styles.loadingText, { color: colors.textSecondary }]}
              >
                Loading the shared interest catalogue…
              </Text>
            </View>
          ) : loadError ? (
            <View style={styles.emptyState}>
              <Ionicons
                name="alert-circle-outline"
                size={28}
                color={colors.warning}
              />
              <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
                Interests couldn't be loaded
              </Text>
              <Text
                style={[
                  styles.emptyDescription,
                  { color: colors.textSecondary },
                ]}
              >
                {loadError}
              </Text>
              <Pressable
                onPress={() => void loadInterests()}
                style={[
                  styles.retryButton,
                  { backgroundColor: colors.primary },
                ]}
              >
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            </View>
          ) : filteredCategories.length ? (
            filteredCategories.map((category) => (
              <InterestCategorySection
                key={category.id}
                category={category}
                selected={selectedInterests}
                onToggle={toggleInterest}
                colors={colors}
                isDark={isDark}
              />
            ))
          ) : (
            <View style={styles.emptyState}>
              <View
                style={[
                  styles.emptyIcon,
                  { backgroundColor: colors.disabledBackground },
                ]}
              >
                <Ionicons
                  name="search-outline"
                  size={22}
                  color={colors.textSecondary}
                />
              </View>
              <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
                {categories.length
                  ? "No interests found"
                  : "No interests available"}
              </Text>
              <Text
                style={[
                  styles.emptyDescription,
                  { color: colors.textSecondary },
                ]}
              >
                {categories.length
                  ? "Try a different word or browse the categories."
                  : "Add active interests to the shared catalogue in Supabase to make them available here and in room creation."}
              </Text>
            </View>
          )}
        </ScrollView>

        <View
          style={[
            styles.footer,
            {
              backgroundColor: colors.background,
              borderTopColor: colors.divider,
            },
          ]}
        >
          <View style={styles.footerMeta}>
            <Text style={[styles.footerCount, { color: colors.textPrimary }]}>
              {selectedInterests.size} selected
            </Text>
            <Text
              style={[
                styles.footerHint,
                { color: canContinue ? colors.online : colors.textSecondary },
              ]}
            >
              {canContinue
                ? "You're ready"
                : `Choose ${remainingInterests} more`}
            </Text>
          </View>
          <Pressable
            onPress={handleContinue}
            disabled={!canContinue || saving || loading}
            style={({ pressed }) => [
              styles.continueButton,
              {
                backgroundColor:
                  canContinue && !loading
                    ? colors.primary
                    : colors.disabledBackground,
                opacity: pressed && canContinue ? 0.9 : 1,
              },
            ]}
          >
            {saving ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text
                style={[
                  styles.continueText,
                  {
                    color:
                      canContinue && !loading ? "#FFFFFF" : colors.disabledText,
                  },
                ]}
              >
                Finish
              </Text>
            )}
            {!saving ? (
              <View
                style={[
                  styles.continueIcon,
                  {
                    backgroundColor: canContinue
                      ? "rgba(255,255,255,0.15)"
                      : isDark
                        ? "rgba(255,255,255,0.04)"
                        : "rgba(15,23,42,0.04)",
                  },
                ]}
              >
                <Ionicons
                  name="checkmark"
                  size={17}
                  color={
                    canContinue && !loading ? "#FFFFFF" : colors.disabledText
                  }
                />
              </View>
            ) : null}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  keyboard: { flex: 1 },
  header: {
    minHeight: 62,
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backButton: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "800",
  },
  headerSpacer: { width: 42, height: 42 },
  scrollContent: { paddingHorizontal: 24, paddingTop: 18 },
  progressSection: { width: "100%" },
  progressTrack: {
    width: "100%",
    height: 7,
    borderRadius: 4,
    overflow: "hidden",
  },
  progressFill: { height: "100%", borderRadius: 4 },
  progressLabels: {
    marginTop: 8,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  progressText: { fontSize: 11.5, lineHeight: 16, fontWeight: "600" },
  intro: { marginTop: 28, paddingBottom: 19 },
  eyebrow: {
    fontSize: 10,
    lineHeight: 15,
    fontWeight: "800",
    letterSpacing: 1.5,
  },
  title: {
    marginTop: 8,
    fontSize: 29,
    lineHeight: 36,
    fontWeight: "900",
    letterSpacing: -1,
  },
  description: {
    marginTop: 7,
    maxWidth: 355,
    fontSize: 14,
    lineHeight: 21,
    fontWeight: "500",
  },
  searchBox: {
    height: 50,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
  },
  searchInput: {
    flex: 1,
    height: 48,
    marginLeft: 9,
    paddingVertical: 0,
    fontSize: 14.5,
    fontWeight: "500",
  },
  searchClear: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  goalsCard: { marginTop: 17, borderWidth: 1, borderRadius: 17, padding: 13 },
  goalsHeader: { marginBottom: 11 },
  goalsTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  goalsTitle: { fontSize: 14.5, lineHeight: 19, fontWeight: "800" },
  goalsOptional: { fontSize: 10, fontWeight: "600" },
  goalsDescription: { marginTop: 2, fontSize: 10.5, lineHeight: 15 },
  goalGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  goalCard: {
    width: "48.3%",
    minHeight: 44,
    borderRadius: 11,
    borderWidth: 1,
    paddingHorizontal: 8,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 7,
  },
  goalIcon: {
    width: 27,
    height: 27,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 7,
  },
  goalText: { flex: 1, fontSize: 11, lineHeight: 14, fontWeight: "600" },
  goalCheck: {
    width: 17,
    height: 17,
    borderRadius: 8.5,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 4,
  },
  selectionStatus: {
    marginTop: 23,
    marginBottom: 7,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  selectionTextArea: { flex: 1 },
  selectionTitle: {
    fontSize: 17,
    lineHeight: 21,
    fontWeight: "800",
    letterSpacing: -0.2,
  },
  selectionSubtitle: {
    marginTop: 2,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: "500",
  },
  selectionBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  selectionCount: { fontSize: 13, fontWeight: "800" },
  categorySection: { marginTop: 23 },
  categoryHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  categoryIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  categoryHeaderText: { flex: 1 },
  categoryTitle: {
    fontSize: 15,
    lineHeight: 19,
    fontWeight: "700",
    letterSpacing: -0.15,
  },
  categoryDescription: {
    marginTop: 2,
    fontSize: 10.5,
    lineHeight: 15,
    fontWeight: "500",
  },
  chips: { flexDirection: "row", flexWrap: "wrap" },
  chip: {
    minHeight: 38,
    borderRadius: 11,
    borderWidth: 1,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 8,
    marginBottom: 8,
  },
  chipText: { fontSize: 12, lineHeight: 16, fontWeight: "600" },
  chipCheck: { marginLeft: 5 },
  emptyState: {
    alignItems: "center",
    paddingVertical: 55,
    paddingHorizontal: 25,
  },
  emptyIcon: {
    width: 50,
    height: 50,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTitle: {
    marginTop: 14,
    fontSize: 16,
    fontWeight: "700",
    textAlign: "center",
  },
  emptyDescription: {
    marginTop: 5,
    textAlign: "center",
    fontSize: 12,
    lineHeight: 18,
  },
  retryButton: {
    marginTop: 13,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
  },
  retryText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  loadingState: { paddingVertical: 48, alignItems: "center", gap: 10 },
  loadingText: { fontSize: 12, textAlign: "center" },
  footer: {
    minHeight: 72,
    paddingHorizontal: 18,
    paddingTop: 9,
    paddingBottom: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
  },
  footerMeta: { flex: 1 },
  footerCount: { fontSize: 12, lineHeight: 16, fontWeight: "700" },
  footerHint: { marginTop: 2, fontSize: 10, lineHeight: 15, fontWeight: "600" },
  continueButton: {
    width: 128,
    minHeight: 50,
    borderRadius: 25,
    paddingLeft: 18,
    paddingRight: 7,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  continueText: { fontSize: 14.5, fontWeight: "800" },
  continueIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
});
