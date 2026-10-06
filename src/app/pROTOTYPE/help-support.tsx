import React, { useMemo, useState } from "react";
import {
  Alert,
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

type HelpItem = {
  title: string;
  description: string;
  icon: keyof typeof Ionicons.glyphMap;
};

const HELP_TOPICS: HelpItem[] = [
  {
    title: "Getting started",
    description:
      "Learn how profiles, Rooms, posts and conversations work on 1Go.",
    icon: "rocket-outline",
  },
  {
    title: "Messages",
    description:
      "Learn about chats, message requests and sending private messages.",
    icon: "chatbubbles-outline",
  },
  {
    title: "Rooms",
    description:
      "Learn how to join, participate in and manage conversations in Rooms.",
    icon: "radio-outline",
  },
  {
    title: "Profile & identity",
    description:
      "Manage your profile, username, followers and public identity.",
    icon: "person-circle-outline",
  },
  {
    title: "Posts & interactions",
    description: "Learn about posts, replies, reactions, mentions and sharing.",
    icon: "document-text-outline",
  },
  {
    title: "Notifications",
    description:
      "Understand follows, mentions, replies, messages and Room activity.",
    icon: "notifications-outline",
  },
];

const FAQ_ITEMS = [
  "How do I send a message?",
  "How do I join a Room?",
  "How do I create a Room?",
  "How do I change my username?",
  "How do I manage message requests?",
  "How do I report an account or Room?",
];

export default function HelpSupportScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();

  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));

  const [searchText, setSearchText] = useState("");

  const filteredTopics = useMemo(() => {
    const query = searchText.trim().toLowerCase();

    if (!query) {
      return HELP_TOPICS;
    }

    return HELP_TOPICS.filter(
      (topic) =>
        topic.title.toLowerCase().includes(query) ||
        topic.description.toLowerCase().includes(query),
    );
  }, [searchText]);

  const filteredFaqs = useMemo(() => {
    const query = searchText.trim().toLowerCase();

    if (!query) {
      return FAQ_ITEMS;
    }

    return FAQ_ITEMS.filter((item) => item.toLowerCase().includes(query));
  }, [searchText]);

  const showComingSoon = (title: string) => {
    Alert.alert(title, "This support option will be connected soon.");
  };

  const openHelpTopic = (topic: HelpItem) => {
    Alert.alert(topic.title, topic.description);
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
      <View style={styles.screen}>
        {/* HEADER */}
        <View
          style={[
            styles.header,
            {
              paddingHorizontal: horizontalPadding,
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

          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[
              styles.headerTitle,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            Help & Support
          </Text>

          <View style={styles.headerSpacer} />
        </View>

        <ScrollView
          style={styles.scrollView}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.contentContainer,
            {
              paddingHorizontal: horizontalPadding,
            },
          ]}
        >
          {/* INTRO */}
          <View style={styles.introSection}>
            <View
              style={[
                styles.introIcon,
                {
                  backgroundColor: colors.disabledBackground,
                },
              ]}
            >
              <Ionicons
                name="help-circle-outline"
                size={30}
                color={colors.primary}
              />
            </View>

            <Text
              style={[
                styles.introTitle,
                {
                  color: colors.textPrimary,
                },
              ]}
            >
              How can we help?
            </Text>

            <Text
              style={[
                styles.introDescription,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              Find answers about your account, conversations, Rooms and
              everything you do on 1Go.
            </Text>
          </View>

          {/* SEARCH */}
          <View
            style={[
              styles.searchContainer,
              {
                backgroundColor: colors.inputBackground,
                borderColor: colors.inputBorder,
              },
            ]}
          >
            <Ionicons
              name="search-outline"
              size={20}
              color={colors.textSecondary}
            />

            <TextInput
              value={searchText}
              onChangeText={setSearchText}
              placeholder="Search help"
              placeholderTextColor={colors.disabledText}
              returnKeyType="search"
              style={[
                styles.searchInput,
                {
                  color: colors.textPrimary,
                },
              ]}
              numberOfLines={1}
            />

            {searchText.length > 0 && (
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => setSearchText("")}
                style={styles.clearButton}
              >
                <Ionicons
                  name="close-circle"
                  size={19}
                  color={colors.textSecondary}
                />
              </TouchableOpacity>
            )}
          </View>

          {/* QUICK SUPPORT */}
          <Text
            style={[
              styles.sectionTitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            SUPPORT
          </Text>

          <View style={styles.supportGrid}>
            <TouchableOpacity
              activeOpacity={0.72}
              onPress={() => showComingSoon("Contact Support")}
              style={[
                styles.supportCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <View
                style={[
                  styles.supportIcon,
                  {
                    backgroundColor: colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons
                  name="mail-outline"
                  size={21}
                  color={colors.primary}
                />
              </View>

              <Text
                style={[
                  styles.supportTitle,
                  {
                    color: colors.textPrimary,
                  },
                ]}
              >
                Contact Support
              </Text>

              <Text
                style={[
                  styles.supportDescription,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                Get help from the 1Go support team.
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.72}
              onPress={() => showComingSoon("Report a Problem")}
              style={[
                styles.supportCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <View
                style={[
                  styles.supportIcon,
                  {
                    backgroundColor: colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons name="bug-outline" size={21} color={colors.primary} />
              </View>

              <Text
                style={[
                  styles.supportTitle,
                  {
                    color: colors.textPrimary,
                  },
                ]}
              >
                Report a Problem
              </Text>

              <Text
                style={[
                  styles.supportDescription,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                Tell us when something is not working correctly.
              </Text>
            </TouchableOpacity>
          </View>

          {/* HELP TOPICS */}
          <Text
            style={[
              styles.sectionTitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            HELP TOPICS
          </Text>

          {filteredTopics.length > 0 ? (
            <View style={styles.topicList}>
              {filteredTopics.map((topic) => (
                <TouchableOpacity
                  key={topic.title}
                  activeOpacity={0.72}
                  onPress={() => openHelpTopic(topic)}
                  style={[
                    styles.topicRow,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.divider,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.topicIconContainer,
                      {
                        backgroundColor: colors.disabledBackground,
                      },
                    ]}
                  >
                    <Ionicons
                      name={topic.icon}
                      size={20}
                      color={colors.textPrimary}
                    />
                  </View>

                  <View style={styles.topicTextContainer}>
                    <Text
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={[
                        styles.topicTitle,
                        {
                          color: colors.textPrimary,
                        },
                      ]}
                    >
                      {topic.title}
                    </Text>

                    <Text
                      numberOfLines={2}
                      ellipsizeMode="tail"
                      style={[
                        styles.topicDescription,
                        {
                          color: colors.textSecondary,
                        },
                      ]}
                    >
                      {topic.description}
                    </Text>
                  </View>

                  <Ionicons
                    name="chevron-forward"
                    size={18}
                    color={colors.textSecondary}
                  />
                </TouchableOpacity>
              ))}
            </View>
          ) : (
            <View
              style={[
                styles.emptyState,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <Ionicons
                name="search-outline"
                size={25}
                color={colors.textSecondary}
              />

              <Text
                style={[
                  styles.emptyTitle,
                  {
                    color: colors.textPrimary,
                  },
                ]}
              >
                No help topics found
              </Text>

              <Text
                style={[
                  styles.emptyDescription,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                Try a different search.
              </Text>
            </View>
          )}

          {/* FAQ */}
          {filteredFaqs.length > 0 && (
            <>
              <Text
                style={[
                  styles.sectionTitle,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                FREQUENTLY ASKED QUESTIONS
              </Text>

              <View
                style={[
                  styles.faqContainer,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.divider,
                  },
                ]}
              >
                {filteredFaqs.map((question, index) => (
                  <TouchableOpacity
                    key={question}
                    activeOpacity={0.72}
                    onPress={() => showComingSoon(question)}
                    style={[
                      styles.faqRow,
                      index !== filteredFaqs.length - 1 && {
                        borderBottomColor: colors.divider,
                        borderBottomWidth: 1,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={2}
                      ellipsizeMode="tail"
                      style={[
                        styles.faqText,
                        {
                          color: colors.textPrimary,
                        },
                      ]}
                    >
                      {question}
                    </Text>

                    <Ionicons
                      name="chevron-forward"
                      size={18}
                      color={colors.textSecondary}
                    />
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}

          {/* SAFETY */}
          <Text
            style={[
              styles.sectionTitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            SAFETY
          </Text>

          <TouchableOpacity
            activeOpacity={0.72}
            onPress={() => showComingSoon("Safety & Reporting")}
            style={[
              styles.safetyCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.divider,
              },
            ]}
          >
            <View
              style={[
                styles.safetyIconContainer,
                {
                  backgroundColor: colors.disabledBackground,
                },
              ]}
            >
              <Ionicons
                name="shield-checkmark-outline"
                size={22}
                color={colors.primary}
              />
            </View>

            <View style={styles.safetyTextContainer}>
              <Text
                style={[
                  styles.safetyTitle,
                  {
                    color: colors.textPrimary,
                  },
                ]}
              >
                Safety & Reporting
              </Text>

              <Text
                numberOfLines={2}
                ellipsizeMode="tail"
                style={[
                  styles.safetyDescription,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                Learn how to block, report and stay safe while using 1Go.
              </Text>
            </View>

            <Ionicons
              name="chevron-forward"
              size={19}
              color={colors.textSecondary}
            />
          </TouchableOpacity>

          {/* COMMUNITY GUIDELINES */}
          <TouchableOpacity
            activeOpacity={0.72}
            onPress={() => showComingSoon("Community Guidelines")}
            style={[
              styles.guidelineRow,
              {
                backgroundColor: colors.surface,
                borderColor: colors.divider,
              },
            ]}
          >
            <Ionicons
              name="people-outline"
              size={20}
              color={colors.textPrimary}
            />

            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[
                styles.guidelineText,
                {
                  color: colors.textPrimary,
                },
              ]}
            >
              Community Guidelines
            </Text>

            <Ionicons
              name="chevron-forward"
              size={18}
              color={colors.textSecondary}
            />
          </TouchableOpacity>

          {/* FOOTER */}
          <View style={styles.footer}>
            <Text
              style={[
                styles.footerBrand,
                {
                  color: colors.disabledText,
                },
              ]}
            >
              1Go
            </Text>

            <Text
              style={[
                styles.footerText,
                {
                  color: colors.disabledText,
                },
              ]}
            >
              Help & Support
            </Text>

            <Text
              style={[
                styles.footerVersion,
                {
                  color: colors.disabledText,
                },
              ]}
            >
              Version 1.0.0
            </Text>
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },

  screen: {
    flex: 1,
  },

  header: {
    minHeight: 62,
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

  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "700",
  },

  headerSpacer: {
    width: 42,
    height: 42,
  },

  scrollView: {
    flex: 1,
  },

  contentContainer: {
    paddingTop: 24,
    paddingBottom: 40,
  },

  introSection: {
    alignItems: "center",
    paddingHorizontal: 10,
    paddingBottom: 22,
  },

  introIcon: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
  },

  introTitle: {
    marginTop: 12,
    fontSize: 20,
    fontWeight: "700",
  },

  introDescription: {
    marginTop: 6,
    maxWidth: 330,
    textAlign: "center",
    fontSize: 13,
    lineHeight: 19,
  },

  searchContainer: {
    minHeight: 48,
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
  },

  searchInput: {
    flex: 1,
    height: 46,
    marginLeft: 9,
    fontSize: 14,
  },

  clearButton: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
  },

  sectionTitle: {
    marginTop: 25,
    marginBottom: 9,
    marginLeft: 3,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.7,
  },

  supportGrid: {
    flexDirection: "row",
    gap: 10,
  },

  supportCard: {
    flex: 1,
    minHeight: 145,
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
  },

  supportIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },

  supportTitle: {
    marginTop: 11,
    fontSize: 14,
    fontWeight: "700",
  },

  supportDescription: {
    marginTop: 5,
    fontSize: 11,
    lineHeight: 16,
  },

  topicList: {
    gap: 9,
  },

  topicRow: {
    minHeight: 72,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: "row",
    alignItems: "center",
  },

  topicIconContainer: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },

  topicTextContainer: {
    flex: 1,
    marginLeft: 13,
    marginRight: 8,
  },

  topicTitle: {
    fontSize: 14,
    fontWeight: "700",
  },

  topicDescription: {
    marginTop: 3,
    fontSize: 11,
    lineHeight: 16,
  },

  emptyState: {
    minHeight: 125,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
  },

  emptyTitle: {
    marginTop: 9,
    fontSize: 14,
    fontWeight: "700",
  },

  emptyDescription: {
    marginTop: 4,
    fontSize: 11,
  },

  faqContainer: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
  },

  faqRow: {
    minHeight: 58,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
  },

  faqText: {
    flex: 1,
    paddingRight: 10,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: "500",
  },

  safetyCard: {
    minHeight: 74,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
  },

  safetyIconContainer: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },

  safetyTextContainer: {
    flex: 1,
    marginLeft: 13,
    marginRight: 8,
  },

  safetyTitle: {
    fontSize: 14,
    fontWeight: "700",
  },

  safetyDescription: {
    marginTop: 3,
    fontSize: 11,
    lineHeight: 16,
  },

  guidelineRow: {
    minHeight: 58,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    marginTop: 9,
    flexDirection: "row",
    alignItems: "center",
  },

  guidelineText: {
    flex: 1,
    marginLeft: 12,
    fontSize: 13,
    fontWeight: "600",
  },

  footer: {
    alignItems: "center",
    marginTop: 30,
  },

  footerBrand: {
    fontSize: 12,
    fontWeight: "700",
  },

  footerText: {
    marginTop: 3,
    fontSize: 10,
  },

  footerVersion: {
    marginTop: 2,
    fontSize: 10,
  },
});
