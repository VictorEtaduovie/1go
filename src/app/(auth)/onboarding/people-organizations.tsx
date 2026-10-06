import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";

import { themes } from "@/theme/colors";
import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";

const electricAzure = themes.electricAzure;

type Tab = "people" | "organizations";

type PersonRecommendation = {
  id: string;
  display_name: string | null;
  username: string | null;
  profile_photo_url: string | null;
  shared_interests: number | null;
};

type OrganizationRecommendation = {
  id: string;
  name: string;
  username: string | null;
  description: string | null;
  logo_url: string | null;
  city: string | null;
  is_verified: boolean;
  shared_interests: number | null;
};

type FollowedIds = {
  people: Set<string>;
  organizations: Set<string>;
};

export default function PeopleOrganizationsScreen() {
  const colorScheme = useColorScheme();
  const { width, height } = useWindowDimensions();

  const colors =
    colorScheme === "dark" ? electricAzure.dark : electricAzure.light;

  const isDark = colorScheme === "dark";

  /*
   * IMPORTANT:
   *
   * This screen now needs:
   *
   * - session
   * - setOnboardingStep
   * - refreshSession
   *
   * because People & Organizations is followed by
   * Rooms Happening Now.
   */
  const { session, setOnboardingStep, refreshSession } = useAuth();

  const [activeTab, setActiveTab] = useState<Tab>("people");

  const [people, setPeople] = useState<PersonRecommendation[]>([]);

  const [organizations, setOrganizations] = useState<
    OrganizationRecommendation[]
  >([]);

  const [followedIds, setFollowedIds] = useState<FollowedIds>({
    people: new Set<string>(),
    organizations: new Set<string>(),
  });

  const [isLoading, setIsLoading] = useState(true);

  const [isFollowing, setIsFollowing] = useState<string | null>(null);

  const [isFinishing, setIsFinishing] = useState(false);

  const isSmallScreen = height < 700;
  const isVerySmallScreen = height < 640;

  const horizontalPadding = Math.max(22, Math.min(30, width * 0.075));

  /*
   * ============================================================
   * LOAD RECOMMENDATIONS + EXISTING FOLLOWS
   * ============================================================
   */

  useEffect(() => {
    let mounted = true;

    const userId = session?.userId;

    if (!userId) {
      setIsLoading(false);
      return;
    }

    const loadRecommendations = async () => {
      try {
        setIsLoading(true);

        const [peopleResponse, organizationsResponse, followsResponse] =
          await Promise.all([
            supabase.rpc("get_people_recommendations", {
              p_limit: 20,
            }),

            supabase.rpc("get_organization_recommendations", {
              p_limit: 20,
            }),

            supabase
              .from("user_follows")
              .select("followed_user_id, followed_organization_id")
              .eq("follower_id", userId),
          ]);

        if (peopleResponse.error) {
          throw peopleResponse.error;
        }

        if (organizationsResponse.error) {
          throw organizationsResponse.error;
        }

        if (followsResponse.error) {
          throw followsResponse.error;
        }

        if (!mounted) {
          return;
        }

        setPeople(
          (peopleResponse.data ?? []) as unknown as PersonRecommendation[],
        );

        setOrganizations(
          (organizationsResponse.data ??
            []) as unknown as OrganizationRecommendation[],
        );

        const peopleFollowIds = new Set<string>();

        const organizationFollowIds = new Set<string>();

        for (const follow of followsResponse.data ?? []) {
          if (follow.followed_user_id) {
            peopleFollowIds.add(follow.followed_user_id);
          }

          if (follow.followed_organization_id) {
            organizationFollowIds.add(follow.followed_organization_id);
          }
        }

        setFollowedIds({
          people: peopleFollowIds,
          organizations: organizationFollowIds,
        });
      } catch (error) {
        console.error(
          "[1Go People & Organizations] Failed to load recommendations:",
          error,
        );

        if (mounted) {
          Alert.alert(
            "Unable to load recommendations",
            error instanceof Error
              ? error.message
              : "We couldn't load recommendations right now. Please try again.",
          );
        }
      } finally {
        if (mounted) {
          setIsLoading(false);
        }
      }
    };

    void loadRecommendations();

    return () => {
      mounted = false;
    };
  }, [session?.userId]);

  /*
   * ============================================================
   * CURRENT RECOMMENDATIONS
   * ============================================================
   */

  const recommendations = useMemo(() => {
    return activeTab === "people" ? people : organizations;
  }, [activeTab, people, organizations]);

  /*
   * ============================================================
   * FOLLOW / UNFOLLOW
   * ============================================================
   */

  const toggleFollow = async (id: string) => {
    if (isFollowing) {
      return;
    }

    const userId = session?.userId;

    if (!userId) {
      Alert.alert(
        "Session unavailable",
        "Your account session could not be found. Please try again.",
      );
      return;
    }

    const isPerson = activeTab === "people";

    const currentlyFollowed = isPerson
      ? followedIds.people.has(id)
      : followedIds.organizations.has(id);

    setIsFollowing(id);

    try {
      if (currentlyFollowed) {
        if (isPerson) {
          const { error } = await supabase
            .from("user_follows")
            .delete()
            .eq("follower_id", userId)
            .eq("followed_user_id", id);

          if (error) {
            throw error;
          }

          setFollowedIds((current) => {
            const nextPeople = new Set(current.people);

            nextPeople.delete(id);

            return {
              people: nextPeople,
              organizations: current.organizations,
            };
          });
        } else {
          const { error } = await supabase
            .from("user_follows")
            .delete()
            .eq("follower_id", userId)
            .eq("followed_organization_id", id);

          if (error) {
            throw error;
          }

          setFollowedIds((current) => {
            const nextOrganizations = new Set(current.organizations);

            nextOrganizations.delete(id);

            return {
              people: current.people,
              organizations: nextOrganizations,
            };
          });
        }
      } else {
        if (isPerson) {
          const { error } = await supabase.from("user_follows").insert({
            follower_id: userId,
            followed_user_id: id,
            followed_organization_id: null,
          });

          if (error) {
            throw error;
          }

          setFollowedIds((current) => {
            const nextPeople = new Set(current.people);

            nextPeople.add(id);

            return {
              people: nextPeople,
              organizations: current.organizations,
            };
          });
        } else {
          const { error } = await supabase.from("user_follows").insert({
            follower_id: userId,
            followed_user_id: null,
            followed_organization_id: id,
          });

          if (error) {
            throw error;
          }

          setFollowedIds((current) => {
            const nextOrganizations = new Set(current.organizations);

            nextOrganizations.add(id);

            return {
              people: current.people,
              organizations: nextOrganizations,
            };
          });
        }
      }
    } catch (error) {
      console.error(
        "[1Go People & Organizations] Follow action failed:",
        error,
      );

      Alert.alert(
        "Unable to update follow",
        error instanceof Error
          ? error.message
          : "We couldn't update this follow right now.",
      );
    } finally {
      setIsFollowing(null);
    }
  };

  /*
   * ============================================================
   * GO TO ROOMS HAPPENING NOW
   * ============================================================
   *
   * This is NOT completion yet.
   *
   * People & Organizations
   *        ↓
   * onboarding_step = "rooms"
   *        ↓
   * Rooms Happening Now
   *        ↓
   * onboarding_step remains "rooms"
   *        ↓
   * Complete screen
   *        ↓
   * Enter 1Go
   *        ↓
   * onboarding_step = "complete"
   */

  const goToRoomsHappeningNow = async () => {
    if (isFinishing) {
      return;
    }

    if (!session?.userId) {
      Alert.alert(
        "Session unavailable",
        "Your account session could not be found. Please try again.",
      );
      return;
    }

    setIsFinishing(true);

    try {
      await setOnboardingStep("rooms");

      await refreshSession();

      router.replace("/(auth)/onboarding/rooms-happening-now");
    } catch (error) {
      console.error("[1Go People & Organizations] Failed to continue:", error);

      Alert.alert(
        "Unable to continue",
        error instanceof Error
          ? error.message
          : "We couldn't continue. Please try again.",
      );
    } finally {
      setIsFinishing(false);
    }
  };

  const handleContinue = () => {
    void goToRoomsHappeningNow();
  };

  const handleSkip = () => {
    void goToRoomsHappeningNow();
  };

  /*
   * ============================================================
   * LOADING STATE
   * ============================================================
   */

  if (isLoading) {
    return (
      <SafeAreaView
        style={[
          styles.safeArea,
          {
            backgroundColor: colors.background,
          },
        ]}
      >
        <View style={styles.loadingState}>
          <Ionicons name="people-outline" size={30} color={colors.primary} />

          <Text
            style={[
              styles.loadingTitle,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            Finding people for you
          </Text>

          <Text
            style={[
              styles.loadingDescription,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            Using your interests to personalize your recommendations…
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      style={[
        styles.safeArea,
        {
          backgroundColor: colors.background,
        },
      ]}
      edges={["top", "bottom"]}
    >
      <View style={styles.container}>
        {/* HEADER */}

        <View
          style={[
            styles.header,
            {
              paddingHorizontal: horizontalPadding,
              paddingTop: isVerySmallScreen ? 8 : 14,
            },
          ]}
        >
          <View style={styles.progressRow}>
            <View
              style={[
                styles.progressTrack,
                {
                  backgroundColor: isDark ? "#25304A" : "#DCE3EF",
                },
              ]}
            >
              <View
                style={[
                  styles.progressFill,
                  {
                    backgroundColor: colors.primary,
                  },
                ]}
              />
            </View>

            <Text
              style={[
                styles.progressText,
                {
                  color: colors.primary,
                },
              ]}
            >
              3 of 4
            </Text>
          </View>

          <Text
            style={[
              styles.title,
              {
                color: colors.textPrimary,
                fontSize: isVerySmallScreen ? 27 : isSmallScreen ? 29 : 31,
              },
            ]}
          >
            People and organizations
            {"\n"}
            you might like
          </Text>

          <Text
            style={[
              styles.subtitle,
              {
                color: colors.textSecondary,
                marginTop: isVerySmallScreen ? 6 : 8,
              },
            ]}
          >
            Follow people and organizations to see their posts and updates.
          </Text>
        </View>

        {/* TABS */}

        <View
          style={[
            styles.tabContainer,
            {
              marginHorizontal: horizontalPadding,
              marginTop: isVerySmallScreen ? 18 : 23,
              backgroundColor: isDark
                ? colors.surface
                : colors.disabledBackground,
              borderColor: colors.border,
            },
          ]}
        >
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{
              selected: activeTab === "people",
            }}
            accessibilityLabel="People"
            onPress={() => setActiveTab("people")}
            style={[
              styles.tab,
              activeTab === "people" && [
                styles.activeTab,
                {
                  backgroundColor: colors.surface,
                },
              ],
            ]}
          >
            <Text
              style={[
                styles.tabText,
                {
                  color:
                    activeTab === "people"
                      ? colors.primary
                      : colors.textSecondary,
                },
              ]}
            >
              People
            </Text>

            {activeTab === "people" && (
              <View
                style={[
                  styles.activeTabIndicator,
                  {
                    backgroundColor: colors.primary,
                  },
                ]}
              />
            )}
          </Pressable>

          <Pressable
            accessibilityRole="tab"
            accessibilityState={{
              selected: activeTab === "organizations",
            }}
            accessibilityLabel="Organizations"
            onPress={() => setActiveTab("organizations")}
            style={[
              styles.tab,
              activeTab === "organizations" && [
                styles.activeTab,
                {
                  backgroundColor: colors.surface,
                },
              ],
            ]}
          >
            <Text
              style={[
                styles.tabText,
                {
                  color:
                    activeTab === "organizations"
                      ? colors.primary
                      : colors.textSecondary,
                },
              ]}
            >
              Organizations
            </Text>

            {activeTab === "organizations" && (
              <View
                style={[
                  styles.activeTabIndicator,
                  {
                    backgroundColor: colors.primary,
                  },
                ]}
              />
            )}
          </Pressable>
        </View>

        {/* RECOMMENDATIONS */}

        <ScrollView
          style={styles.listScrollView}
          contentContainerStyle={[
            styles.listContent,
            {
              paddingHorizontal: horizontalPadding,
              paddingTop: isVerySmallScreen ? 14 : 18,
              paddingBottom: 20,
            },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {recommendations.length > 0 ? (
            recommendations.map((item) => {
              const itemId = item.id;

              const isFollowed =
                activeTab === "people"
                  ? followedIds.people.has(itemId)
                  : followedIds.organizations.has(itemId);

              const isBusy = isFollowing === itemId;

              const displayName =
                activeTab === "people"
                  ? ((item as PersonRecommendation).display_name ??
                    "1Go member")
                  : (item as OrganizationRecommendation).name;

              const username =
                activeTab === "people"
                  ? (item as PersonRecommendation).username
                  : (item as OrganizationRecommendation).username;

              const photoUrl =
                activeTab === "people"
                  ? (item as PersonRecommendation).profile_photo_url
                  : (item as OrganizationRecommendation).logo_url;

              const verified =
                activeTab === "organizations" &&
                (item as OrganizationRecommendation).is_verified;

              const city =
                activeTab === "organizations"
                  ? (item as OrganizationRecommendation).city
                  : null;

              return (
                <View key={item.id} style={styles.recommendationRow}>
                  <View
                    style={[
                      styles.avatar,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Image
                      source={
                        photoUrl
                          ? {
                              uri: photoUrl,
                            }
                          : require("@/assets/images/icon.png")
                      }
                      style={styles.avatarImage}
                      resizeMode="cover"
                    />
                  </View>

                  <View style={styles.identity}>
                    <View style={styles.nameRow}>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.name,
                          {
                            color: colors.textPrimary,
                          },
                        ]}
                      >
                        {displayName}
                      </Text>

                      {verified && (
                        <Ionicons
                          name="checkmark-circle"
                          size={17}
                          color={colors.primary}
                          style={styles.verifiedIcon}
                        />
                      )}
                    </View>

                    <Text
                      numberOfLines={1}
                      style={[
                        styles.username,
                        {
                          color: colors.textSecondary,
                        },
                      ]}
                    >
                      {username
                        ? `@${username.replace(/^@/, "")}`
                        : activeTab === "people"
                          ? "1Go member"
                          : "Organization"}
                    </Text>

                    {city && (
                      <View style={styles.cityRow}>
                        <Ionicons
                          name="location-outline"
                          size={12}
                          color={colors.textSecondary}
                        />

                        <Text
                          numberOfLines={1}
                          style={[
                            styles.cityText,
                            {
                              color: colors.textSecondary,
                            },
                          ]}
                        >
                          {city}
                        </Text>
                      </View>
                    )}
                  </View>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      isFollowed
                        ? `Unfollow ${displayName}`
                        : `Follow ${displayName}`
                    }
                    accessibilityState={{
                      selected: isFollowed,
                      disabled: !!isFollowing,
                    }}
                    disabled={!!isFollowing}
                    onPress={() => void toggleFollow(item.id)}
                    style={({ pressed }) => [
                      styles.followButton,
                      {
                        backgroundColor: isFollowed
                          ? colors.surface
                          : pressed
                            ? colors.primaryPressed
                            : colors.primary,
                        borderColor: colors.primary,
                        opacity: isBusy ? 0.65 : pressed ? 0.94 : 1,
                      },
                    ]}
                  >
                    {isBusy ? (
                      <Ionicons
                        name="ellipsis-horizontal"
                        size={16}
                        color={isFollowed ? colors.primary : "#FFFFFF"}
                      />
                    ) : (
                      <Text
                        style={[
                          styles.followButtonText,
                          {
                            color: isFollowed ? colors.primary : "#FFFFFF",
                          },
                        ]}
                      >
                        {isFollowed ? "Following" : "Follow"}
                      </Text>
                    )}
                  </Pressable>
                </View>
              );
            })
          ) : (
            <View style={styles.emptyState}>
              <View
                style={[
                  styles.emptyIcon,
                  {
                    backgroundColor: colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons
                  name={
                    activeTab === "people"
                      ? "people-outline"
                      : "business-outline"
                  }
                  size={24}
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
                No recommendations yet
              </Text>

              <Text
                style={[
                  styles.emptyDescription,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                {activeTab === "people"
                  ? "We'll show people who share interests with you as more profiles become available."
                  : "We'll show organizations that match your interests as they become available."}
              </Text>
            </View>
          )}
        </ScrollView>

        {/* BOTTOM ACTIONS */}

        <View
          style={[
            styles.bottomSection,
            {
              paddingHorizontal: horizontalPadding,
              paddingBottom: isVerySmallScreen ? 8 : 12,
              backgroundColor: colors.background,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continue"
            accessibilityState={{
              disabled: isFinishing,
            }}
            disabled={isFinishing}
            onPress={handleContinue}
            style={({ pressed }) => [
              styles.continueButton,
              {
                backgroundColor: pressed
                  ? colors.primaryPressed
                  : colors.primary,
                opacity: isFinishing ? 0.65 : pressed ? 0.94 : 1,
              },
            ]}
          >
            <Text style={styles.continueText}>
              {isFinishing ? "Opening..." : "Continue"}
            </Text>

            {!isFinishing && (
              <View style={styles.continueIcon}>
                <Ionicons name="arrow-forward" size={17} color="#FFFFFF" />
              </View>
            )}
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Skip"
            accessibilityState={{
              disabled: isFinishing,
            }}
            disabled={isFinishing}
            onPress={handleSkip}
            hitSlop={8}
            style={({ pressed }) => [
              styles.skipButton,
              {
                opacity: isFinishing ? 0.4 : pressed ? 0.6 : 1,
              },
            ]}
          >
            <Text
              style={[
                styles.skipText,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              Skip
            </Text>
          </Pressable>
        </View>
      </View>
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

  /* =========================
      HEADER
  ========================= */

  header: {
    width: "100%",
  },

  progressRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 17,
  },

  progressTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    overflow: "hidden",
    marginRight: 10,
  },

  progressFill: {
    width: "100%",
    height: "100%",
    borderRadius: 3,
  },

  progressText: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: "700",
  },

  title: {
    fontWeight: "900",
    letterSpacing: -0.8,
    lineHeight: 37,
  },

  subtitle: {
    fontSize: 14.5,
    lineHeight: 21,
    fontWeight: "500",
  },

  /* =========================
      TABS
  ========================= */

  tabContainer: {
    minHeight: 55,
    borderRadius: 17,
    borderWidth: 1,
    flexDirection: "row",
    overflow: "hidden",
  },

  tab: {
    flex: 1,
    minHeight: 55,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    paddingHorizontal: 8,
  },

  activeTab: {
    borderRadius: 15,
  },

  tabText: {
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: "700",
  },

  activeTabIndicator: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    borderRadius: 3,
  },

  /* =========================
      LIST
  ========================= */

  listScrollView: {
    flex: 1,
  },

  listContent: {
    flexGrow: 1,
  },

  recommendationRow: {
    minHeight: 77,
    flexDirection: "row",
    alignItems: "center",
  },

  /* =========================
      AVATAR
  ========================= */

  avatar: {
    width: 53,
    height: 53,
    borderRadius: 26.5,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },

  avatarImage: {
    width: "100%",
    height: "100%",
    borderRadius: 26.5,
  },

  /* =========================
      IDENTITY
  ========================= */

  identity: {
    flex: 1,
    minWidth: 0,
    marginLeft: 13,
    marginRight: 10,
  },

  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    minWidth: 0,
  },

  name: {
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "800",
  },

  verifiedIcon: {
    marginLeft: 5,
  },

  username: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "500",
  },

  cityRow: {
    marginTop: 2,
    flexDirection: "row",
    alignItems: "center",
  },

  cityText: {
    marginLeft: 3,
    flexShrink: 1,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },

  /* =========================
      FOLLOW
  ========================= */

  followButton: {
    minWidth: 98,
    height: 42,
    paddingHorizontal: 17,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },

  followButtonText: {
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: "800",
  },

  /* =========================
      EMPTY
  ========================= */

  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    paddingVertical: 50,
  },

  emptyIcon: {
    width: 54,
    height: 54,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },

  emptyTitle: {
    marginTop: 14,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: "800",
    textAlign: "center",
  },

  emptyDescription: {
    marginTop: 6,
    maxWidth: 320,
    fontSize: 12.5,
    lineHeight: 19,
    fontWeight: "500",
    textAlign: "center",
  },

  /* =========================
      BOTTOM ACTIONS
  ========================= */

  bottomSection: {
    paddingTop: 10,
  },

  continueButton: {
    width: "100%",
    height: 59,
    borderRadius: 30,
    paddingLeft: 21,
    paddingRight: 9,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  continueText: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "800",
  },

  continueIcon: {
    width: 39,
    height: 39,
    borderRadius: 19.5,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.15)",
  },

  skipButton: {
    minHeight: 38,
    marginTop: 3,
    alignItems: "center",
    justifyContent: "center",
  },

  skipText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "700",
  },

  /* =========================
      LOADING
  ========================= */

  loadingState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 30,
  },

  loadingTitle: {
    marginTop: 14,
    fontSize: 17,
    fontWeight: "800",
    textAlign: "center",
  },

  loadingDescription: {
    marginTop: 6,
    maxWidth: 300,
    fontSize: 12.5,
    lineHeight: 18,
    textAlign: "center",
  },
});
