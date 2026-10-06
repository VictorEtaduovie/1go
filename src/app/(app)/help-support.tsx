import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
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
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";

import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";

type HelpArticleId =
  | "getting-started"
  | "messages"
  | "rooms"
  | "profile"
  | "posts"
  | "notifications"
  | "safety"
  | "guidelines";

type HelpArticle = {
  id: HelpArticleId;
  title: string;
  description: string;
  icon: keyof typeof Ionicons.glyphMap;
  sections: {
    heading?: string;
    body?: string;
    bullets?: string[];
  }[];
};

type TicketCategory =
  | "account_onboarding"
  | "messages"
  | "rooms"
  | "posts"
  | "notifications"
  | "safety"
  | "bug"
  | "other";

type TicketSummary = {
  id: string;
  ticket_number: number;
  category: TicketCategory;
  subject: string;
  description: string;
  status: "open" | "in_progress" | "resolved" | "closed";
  priority: "low" | "normal" | "high" | "urgent";
  admin_response: string | null;
  created_at: string;
};

const HELP_ARTICLES: HelpArticle[] = [
  {
    id: "getting-started",
    title: "Getting started",
    description:
      "Create your account, complete your profile, choose your interests and begin discovering people and conversations on 1Go.",
    icon: "rocket-outline",
    sections: [
      {
        heading: "1. Continue with Google",
        body: "Start by continuing with your Google account using the Gmail address you want associated with your 1Go account. This establishes your 1Go account and lets you continue into the onboarding process.",
      },
      {
        heading: "2. Complete your profile",
        body: "Next, provide the profile information required to establish your identity on 1Go. Your profile is the identity other people see when you participate, publish posts, join Rooms, follow people or continue a conversation privately.",
      },
      {
        heading: "3. Choose your interests",
        body: "Select the interests that best describe the conversations and subjects you care about. These interests help 1Go understand what kinds of people, Rooms, topics and activity may be relevant to you.",
      },
      {
        heading: "4. Build your starting network",
        body: "During onboarding, 1Go can introduce you to people you may want to follow. Following an identity tells 1Go that you want to keep seeing what that person or organization publishes.",
      },
      {
        heading: "5. Enter 1Go",
        body: "Once onboarding is complete, you enter the main application. For You helps you see what is happening, Discover helps you find Rooms, people, organizations and topics, Messages handles private relationships, and Profile manages your identity.",
      },
      {
        heading: "What to do first",
        bullets: [
          "Browse For You and look at the current activity.",
          "Open Discover to find live Rooms and people.",
          "Join a conversation that interests you.",
          "Follow people you want to continue seeing.",
          "Use Messages when you want a private conversation.",
        ],
      },
    ],
  },
  {
    id: "messages",
    title: "Messages",
    description:
      "Learn how private conversations, requests and relationship controls work on 1Go.",
    icon: "chatbubbles-outline",
    sections: [
      {
        heading: "Private conversations",
        body: "Messages are the private relationship layer of 1Go. Open Messages to continue an existing one-to-one conversation or start a new private conversation when permitted.",
      },
      {
        heading: "Message requests",
        body: "When someone is outside an established relationship, a conversation can begin through a message request. Requests keep unfamiliar private conversations separate from established chats.",
      },
      {
        heading: "From a Room or profile",
        body: "A person you discover in a Room can become a longer-term connection. You can view their profile and, where appropriate, follow or message them. Joining a Room and following someone are different actions: Join is participation; Follow is an ongoing relationship with their published content; Message is private communication.",
      },
      {
        heading: "Safety",
        bullets: [
          "Block users when you no longer want them to interact with you.",
          "Report users or inappropriate activity when necessary.",
          "Do not share private account information publicly.",
        ],
      },
    ],
  },
  {
    id: "rooms",
    title: "Rooms",
    description:
      "Find live conversations, join Rooms, participate and understand how Room types work.",
    icon: "radio-outline",
    sections: [
      {
        heading: "What is a Room?",
        body: "Rooms are the core live-conversation experience in 1Go. They let people enter an active conversation, participate in real time and meet others around a shared topic or interest.",
      },
      {
        heading: "Finding a Room",
        body: "Discover is the primary place to find Rooms. You can browse live Rooms, search by topic and explore recommended conversations.",
      },
      {
        heading: "Joining",
        bullets: [
          "Open a Room you want to explore.",
          "Review its title, topic, status and participant activity.",
          "Join when you are ready to participate.",
        ],
      },
      {
        heading: "Room types",
        body: "The MVP supports public and private visibility, as well as temporary Rooms. Temporary Rooms have a defined lifetime and expire when their duration ends. The creator acts as the Room host/moderator for the Room they create.",
      },
      {
        heading: "From posts to Rooms",
        body: "A post can connect directly to a relevant live Room. When a post points to an active Room, the purpose is to move the conversation from the feed into live participation.",
      },
    ],
  },
  {
    id: "profile",
    title: "Profile & identity",
    description:
      "Understand your profile, username, interests, followers and the difference between Follow, Join and Message.",
    icon: "person-circle-outline",
    sections: [
      {
        heading: "Your profile",
        body: "Your profile is your identity on 1Go. It can contain your display name, username, profile photo, bio and conversation interests, along with your published posts and Rooms.",
      },
      {
        heading: "Follow",
        body: "Follow means: show me what this person or organization publishes. Following creates an ongoing relationship and informs the Following side of the feed.",
      },
      {
        heading: "Join",
        body: "Join means: let me participate in this live conversation. Joining a Room does not automatically mean you are following every participant.",
      },
      {
        heading: "Message",
        body: "Message means: I want a private conversation. Private messaging is separate from Room participation and public posts.",
      },
      {
        heading: "Your profile information",
        bullets: [
          "Keep your username accurate and recognizable.",
          "Use your bio and interests to help people understand what you care about.",
          "Your public profile should not expose private account credentials or other sensitive information.",
        ],
      },
    ],
  },
  {
    id: "posts",
    title: "Posts & interactions",
    description:
      "Learn how posts, reactions, comments, replies, shares and Room connections work.",
    icon: "document-text-outline",
    sections: [
      {
        heading: "Creating a post",
        body: "Create Post is one of the main creation actions in 1Go. A post can contain text and supported media. Posts are designed to start or surface useful conversation rather than replace the live Room experience.",
      },
      {
        heading: "Like, comment and share",
        bullets: [
          "Like a post to show lightweight appreciation.",
          "Comment to join the discussion around the post.",
          "Share a post when you want to pass it on through the device sharing flow.",
        ],
      },
      {
        heading: "Replies to comments",
        body: "Comments support threaded discussion. You can reply to a comment, and another person can reply to that reply. This allows a conversation to continue through multiple levels rather than being limited to one flat comment layer.",
      },
      {
        heading: "Post-to-Room conversations",
        body: "Where a relevant live Room exists, a post can provide a direct path into that Room. This is an important part of the 1Go experience: the feed introduces the topic and the Room gives people a place to talk about it live.",
      },
      {
        heading: "If something is wrong",
        body: "Use the reporting controls when a post or interaction violates the platform's safety expectations. You can also use blocking to control who can interact with you.",
      },
    ],
  },
  {
    id: "notifications",
    title: "Notifications",
    description:
      "Understand the activity alerts that help you return to meaningful conversations and relationships.",
    icon: "notifications-outline",
    sections: [
      {
        heading: "What notifications can cover",
        bullets: [
          "Replies to your posts or comments.",
          "Follows and relationship activity.",
          "Mentions.",
          "Private-message activity.",
          "Room invitations and relevant Room activity.",
          "Meaningful live/start alerts where applicable.",
        ],
      },
      {
        heading: "Why notifications matter",
        body: "Notifications are intended to bring you back to meaningful activity: conversations, relationships and Rooms that are relevant to you. They should support the 1Go loop rather than encourage unnecessary engagement.",
      },
    ],
  },
  {
    id: "safety",
    title: "Safety & Reporting",
    description:
      "Learn how to block, report and respond when something on 1Go is not appropriate.",
    icon: "shield-checkmark-outline",
    sections: [
      {
        heading: "Block",
        body: "Blocking is available when you want to stop another user from interacting with you. It is a personal safety control and should be used when necessary.",
      },
      {
        heading: "Report",
        body: "Reports are used to bring potentially harmful or inappropriate activity to moderation. The MVP supports reporting users and Room/message-related activity through the platform's moderation system.",
      },
      {
        heading: "Public Room protections",
        bullets: [
          "Public-room messaging is subject to moderation and anti-spam controls.",
          "Links and phone numbers are restricted in public-room messages.",
          "Repeated or abusive messaging can be restricted.",
          "Public-room media rules are more restrictive than private communication.",
        ],
      },
      {
        heading: "Need help with a product problem?",
        body: "Use Contact Support to create a support ticket. Use Report a Problem when you believe something is malfunctioning or behaving incorrectly.",
      },
    ],
  },
  {
    id: "guidelines",
    title: "Community Guidelines",
    description:
      "The principles that keep 1Go useful, conversational and safe for everyone.",
    icon: "people-outline",
    sections: [
      {
        heading: "Conversation first",
        body: "1Go is designed around people participating in conversation. Treat Rooms, posts and private conversations as places for real people, not as spaces for abuse or manipulation.",
      },
      {
        heading: "Respect other people",
        bullets: [
          "Do not harass, threaten or deliberately intimidate other users.",
          "Do not use spam or repetitive behavior to disrupt conversations.",
          "Do not misuse Rooms to create harmful or abusive environments.",
        ],
      },
      {
        heading: "Protect private information",
        bullets: [
          "Do not publish another person's private information.",
          "Do not post phone numbers or prohibited links in public Rooms.",
          "Remember that profiles, posts and Rooms are different from private conversations.",
        ],
      },
      {
        heading: "Use reporting and blocking",
        body: "When something violates the rules or makes you feel unsafe, use the available block and report controls rather than escalating the situation yourself.",
      },
    ],
  },
];

const TOPIC_ORDER = HELP_ARTICLES.filter((article) =>
  [
    "getting-started",
    "messages",
    "rooms",
    "profile",
    "posts",
    "notifications",
  ].includes(article.id),
);

const TICKET_CATEGORIES: { key: TicketCategory; label: string }[] = [
  { key: "account_onboarding", label: "Account & onboarding" },
  { key: "messages", label: "Messages" },
  { key: "rooms", label: "Rooms" },
  { key: "posts", label: "Posts & interactions" },
  { key: "notifications", label: "Notifications" },
  { key: "safety", label: "Safety" },
  { key: "bug", label: "Bug report" },
  { key: "other", label: "Other" },
];

function ticketCategoryLabel(value: TicketCategory) {
  return TICKET_CATEGORIES.find((item) => item.key === value)?.label ?? "Other";
}

function formatTicketDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  return date.toLocaleDateString([], {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function statusLabel(value: TicketSummary["status"]) {
  if (value === "in_progress") return "In progress";
  if (value === "resolved") return "Resolved";
  if (value === "closed") return "Closed";
  return "Open";
}

export default function HelpSupportScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();
  const { session } = useAuth();

  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));
  const currentUserId = session?.userId ?? null;

  const [searchText, setSearchText] = useState("");
  const [activeArticleId, setActiveArticleId] = useState<HelpArticleId | null>(
    null,
  );
  const [ticketVisible, setTicketVisible] = useState(false);
  const [ticketCategory, setTicketCategory] = useState<TicketCategory>("other");
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketDescription, setTicketDescription] = useState("");
  const [ticketSubmitting, setTicketSubmitting] = useState(false);
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [tickets, setTickets] = useState<TicketSummary[]>([]);
  const [expandedFaq, setExpandedFaq] = useState<string | null>(null);

  const activeArticle = useMemo(
    () =>
      HELP_ARTICLES.find((article) => article.id === activeArticleId) ?? null,
    [activeArticleId],
  );

  const filteredTopics = useMemo(() => {
    const query = searchText.trim().toLowerCase();

    if (!query) return TOPIC_ORDER;

    return TOPIC_ORDER.filter(
      (topic) =>
        topic.title.toLowerCase().includes(query) ||
        topic.description.toLowerCase().includes(query),
    );
  }, [searchText]);

  const filteredFaqs = useMemo(() => {
    const faqs = [
      {
        question: "How do I create my 1Go account?",
        answer:
          "Start by continuing with Google using the Gmail account you want to use for 1Go, then complete your profile, interests and initial follow choices before entering the main app.",
      },
      {
        question: "How do I send a private message?",
        answer:
          "Open Messages and select the conversation you want to continue. When a conversation has not yet been established, it may begin as a message request.",
      },
      {
        question: "How do I join a Room?",
        answer:
          "Open Discover, browse or search for a Room, review the Room details and choose Join Room when you are ready to participate.",
      },
      {
        question: "How do I create a Room?",
        answer:
          "Use the + creation hub and choose Create Room. The MVP uses Rooms as the primary live/community conversation object and supports public, private and temporary visibility options.",
      },
      {
        question: "How do I change my username?",
        answer:
          "Open your Profile, choose the profile editing controls and update your username when the new username is available and valid.",
      },
      {
        question: "How do I report or block someone?",
        answer:
          "Use the available safety or moderation controls on the relevant profile, Room or conversation. Blocking is for controlling your own interaction; reporting sends the issue into moderation.",
      },
    ];

    const query = searchText.trim().toLowerCase();
    if (!query) return faqs;

    return faqs.filter(
      (item) =>
        item.question.toLowerCase().includes(query) ||
        item.answer.toLowerCase().includes(query),
    );
  }, [searchText]);

  const loadTickets = async () => {
    if (!currentUserId) return;

    setTicketsLoading(true);

    try {
      const { data, error } = await supabase
        .from("support_tickets")
        .select(
          "id, ticket_number, category, subject, description, status, priority, admin_response, created_at",
        )
        .eq("user_id", currentUserId)
        .order("created_at", { ascending: false })
        .limit(10);

      if (error) throw error;
      setTickets((data ?? []) as TicketSummary[]);
    } catch (error) {
      console.error("[1Go Help Support] Ticket load failed:", error);
      Alert.alert(
        "Could not load support requests",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setTicketsLoading(false);
    }
  };

  useEffect(() => {
    if (currentUserId) {
      void loadTickets();
    }
  }, [currentUserId]);

  const openTicketForm = (preset: TicketCategory = "other") => {
    setTicketCategory(preset);
    setTicketSubject("");
    setTicketDescription("");
    setTicketVisible(true);
  };

  const submitTicket = async () => {
    if (!currentUserId || ticketSubmitting) return;

    const subject = ticketSubject.trim();
    const description = ticketDescription.trim();

    if (subject.length < 3) {
      Alert.alert(
        "Subject required",
        "Please provide a short subject for your request.",
      );
      return;
    }

    if (description.length < 10) {
      Alert.alert(
        "More detail needed",
        "Please describe the issue in a little more detail so the support team can investigate it.",
      );
      return;
    }

    setTicketSubmitting(true);

    try {
      const { data, error } = await supabase
        .from("support_tickets")
        .insert({
          user_id: currentUserId,
          category: ticketCategory,
          subject,
          description,
          priority: ticketCategory === "safety" ? "high" : "normal",
          metadata: {
            source: "help_and_support",
            app_version: "1.0.0",
          },
        })
        .select("ticket_number")
        .single();

      if (error) throw error;

      setTicketVisible(false);
      setTicketSubject("");
      setTicketDescription("");

      await loadTickets();

      Alert.alert(
        "Support request submitted",
        `Your request has been received. Ticket #${data.ticket_number} has been created.`,
      );
    } catch (error) {
      console.error("[1Go Help Support] Ticket creation failed:", error);
      Alert.alert(
        "Could not submit request",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setTicketSubmitting(false);
    }
  };

  const renderArticle = () => {
    if (!activeArticle) return null;

    return (
      <SafeAreaView
        edges={["top", "bottom"]}
        style={[styles.safeArea, { backgroundColor: colors.background }]}
      >
        <View style={styles.screen}>
          <View
            style={[
              styles.header,
              {
                paddingHorizontal: horizontalPadding,
                borderBottomColor: colors.divider,
              },
            ]}
          >
            <Pressable
              hitSlop={8}
              onPress={() => setActiveArticleId(null)}
              style={styles.headerButton}
            >
              <Ionicons
                name="arrow-back"
                size={23}
                color={colors.textPrimary}
              />
            </Pressable>

            <Text
              numberOfLines={1}
              style={[styles.headerTitle, { color: colors.textPrimary }]}
            >
              {activeArticle.title}
            </Text>

            <View style={styles.headerSpacer} />
          </View>

          <ScrollView
            style={styles.scrollView}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.articleContainer,
              { paddingHorizontal: horizontalPadding },
            ]}
          >
            <View
              style={[
                styles.articleIntroCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <View
                style={[
                  styles.articleIcon,
                  { backgroundColor: colors.disabledBackground },
                ]}
              >
                <Ionicons
                  name={activeArticle.icon}
                  size={24}
                  color={colors.primary}
                />
              </View>

              <Text
                style={[styles.articleTitle, { color: colors.textPrimary }]}
              >
                {activeArticle.title}
              </Text>

              <Text
                style={[
                  styles.articleDescription,
                  { color: colors.textSecondary },
                ]}
              >
                {activeArticle.description}
              </Text>
            </View>

            {activeArticle.sections.map((section, index) => (
              <View
                key={`${activeArticle.id}-${index}`}
                style={styles.articleSection}
              >
                {section.heading ? (
                  <Text
                    style={[
                      styles.articleHeading,
                      { color: colors.textPrimary },
                    ]}
                  >
                    {section.heading}
                  </Text>
                ) : null}

                {section.body ? (
                  <Text
                    style={[
                      styles.articleBody,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {section.body}
                  </Text>
                ) : null}

                {section.bullets?.map((bullet) => (
                  <View key={bullet} style={styles.bulletRow}>
                    <View
                      style={[
                        styles.bulletDot,
                        { backgroundColor: colors.primary },
                      ]}
                    />
                    <Text
                      style={[
                        styles.articleBody,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {bullet}
                    </Text>
                  </View>
                ))}
              </View>
            ))}

            {activeArticle.id === "safety" ? (
              <Pressable
                onPress={() => openTicketForm("safety")}
                style={[
                  styles.articleAction,
                  { backgroundColor: colors.primary },
                ]}
              >
                <Ionicons name="flag-outline" size={18} color="#FFFFFF" />
                <Text style={styles.articleActionText}>
                  Report a safety concern
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
      </SafeAreaView>
    );
  };

  if (activeArticle) {
    return renderArticle();
  }

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <View style={styles.screen}>
        <View
          style={[
            styles.header,
            {
              paddingHorizontal: horizontalPadding,
              borderBottomColor: colors.divider,
            },
          ]}
        >
          <Pressable
            hitSlop={8}
            onPress={() => router.back()}
            style={styles.headerButton}
          >
            <Ionicons name="arrow-back" size={23} color={colors.textPrimary} />
          </Pressable>

          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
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
            { paddingHorizontal: horizontalPadding },
          ]}
        >
          <View style={styles.introSection}>
            <View
              style={[
                styles.introIcon,
                { backgroundColor: colors.disabledBackground },
              ]}
            >
              <Ionicons
                name="help-circle-outline"
                size={30}
                color={colors.primary}
              />
            </View>

            <Text style={[styles.introTitle, { color: colors.textPrimary }]}>
              How can we help?
            </Text>

            <Text
              style={[styles.introDescription, { color: colors.textSecondary }]}
            >
              Find clear answers about your account, Rooms, posts, messages,
              notifications and staying safe on 1Go.
            </Text>
          </View>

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
              style={[styles.searchInput, { color: colors.textPrimary }]}
              numberOfLines={1}
            />

            {searchText.length > 0 ? (
              <Pressable
                hitSlop={6}
                onPress={() => setSearchText("")}
                style={styles.clearButton}
              >
                <Ionicons
                  name="close-circle"
                  size={19}
                  color={colors.textSecondary}
                />
              </Pressable>
            ) : null}
          </View>

          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            SUPPORT
          </Text>

          <View style={styles.supportGrid}>
            <Pressable
              onPress={() => openTicketForm("other")}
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
                  { backgroundColor: colors.disabledBackground },
                ]}
              >
                <Ionicons
                  name="mail-outline"
                  size={21}
                  color={colors.primary}
                />
              </View>
              <Text
                style={[styles.supportTitle, { color: colors.textPrimary }]}
              >
                Contact Support
              </Text>
              <Text
                style={[
                  styles.supportDescription,
                  { color: colors.textSecondary },
                ]}
              >
                Create a support request and receive a ticket number.
              </Text>
            </Pressable>

            <Pressable
              onPress={() => openTicketForm("bug")}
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
                  { backgroundColor: colors.disabledBackground },
                ]}
              >
                <Ionicons name="bug-outline" size={21} color={colors.primary} />
              </View>
              <Text
                style={[styles.supportTitle, { color: colors.textPrimary }]}
              >
                Report a Problem
              </Text>
              <Text
                style={[
                  styles.supportDescription,
                  { color: colors.textSecondary },
                ]}
              >
                Tell us about something that is not working correctly.
              </Text>
            </Pressable>
          </View>

          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            HELP TOPICS
          </Text>

          {filteredTopics.length > 0 ? (
            <View style={styles.topicList}>
              {filteredTopics.map((topic) => (
                <Pressable
                  key={topic.id}
                  onPress={() => setActiveArticleId(topic.id)}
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
                      { backgroundColor: colors.disabledBackground },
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
                      style={[styles.topicTitle, { color: colors.textPrimary }]}
                    >
                      {topic.title}
                    </Text>
                    <Text
                      numberOfLines={2}
                      style={[
                        styles.topicDescription,
                        { color: colors.textSecondary },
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
                </Pressable>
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
              <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
                No help topics found
              </Text>
              <Text
                style={[
                  styles.emptyDescription,
                  { color: colors.textSecondary },
                ]}
              >
                Try a different search.
              </Text>
            </View>
          )}

          {filteredFaqs.length > 0 ? (
            <>
              <Text
                style={[styles.sectionTitle, { color: colors.textSecondary }]}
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
                {filteredFaqs.map((item, index) => {
                  const expanded = expandedFaq === item.question;

                  return (
                    <View
                      key={item.question}
                      style={
                        index !== filteredFaqs.length - 1
                          ? {
                              borderBottomColor: colors.divider,
                              borderBottomWidth: 1,
                            }
                          : undefined
                      }
                    >
                      <Pressable
                        onPress={() =>
                          setExpandedFaq(expanded ? null : item.question)
                        }
                        style={styles.faqRow}
                      >
                        <Text
                          style={[
                            styles.faqText,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {item.question}
                        </Text>
                        <Ionicons
                          name={expanded ? "chevron-up" : "chevron-down"}
                          size={18}
                          color={colors.textSecondary}
                        />
                      </Pressable>

                      {expanded ? (
                        <View style={styles.faqAnswerWrap}>
                          <Text
                            style={[
                              styles.faqAnswer,
                              { color: colors.textSecondary },
                            ]}
                          >
                            {item.answer}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            </>
          ) : null}

          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            YOUR SUPPORT REQUESTS
          </Text>

          <View
            style={[
              styles.ticketsContainer,
              { backgroundColor: colors.surface, borderColor: colors.divider },
            ]}
          >
            {tickets.length === 0 && !ticketsLoading ? (
              <View style={styles.ticketsEmpty}>
                <Ionicons
                  name="document-text-outline"
                  size={28}
                  color={colors.textSecondary}
                />
                <Text
                  style={[
                    styles.ticketsEmptyTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  No support requests yet
                </Text>
                <Text
                  style={[
                    styles.ticketsEmptyDescription,
                    { color: colors.textSecondary },
                  ]}
                >
                  Your submitted support tickets will appear here.
                </Text>
                <Pressable
                  onPress={() => openTicketForm("other")}
                  style={[
                    styles.smallPrimaryButton,
                    { backgroundColor: colors.primary },
                  ]}
                >
                  <Text style={styles.smallPrimaryButtonText}>
                    Create support request
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {ticketsLoading ? (
              <View style={styles.ticketsLoading}>
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : null}

            {!ticketsLoading
              ? tickets.map((ticket, index) => (
                  <View
                    key={ticket.id}
                    style={[
                      styles.ticketRow,
                      index !== tickets.length - 1 && {
                        borderBottomColor: colors.divider,
                        borderBottomWidth: 1,
                      },
                    ]}
                  >
                    <View style={styles.ticketMain}>
                      <Text
                        style={[styles.ticketNumber, { color: colors.primary }]}
                      >
                        #{ticket.ticket_number}
                      </Text>
                      <Text
                        numberOfLines={2}
                        style={[
                          styles.ticketSubject,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {ticket.subject}
                      </Text>
                      <Text
                        style={[
                          styles.ticketMeta,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {ticketCategoryLabel(ticket.category)} ·{" "}
                        {formatTicketDate(ticket.created_at)}
                      </Text>
                      {ticket.admin_response ? (
                        <Text
                          style={[
                            styles.ticketResponse,
                            { color: colors.textSecondary },
                          ]}
                        >
                          Support: {ticket.admin_response}
                        </Text>
                      ) : null}
                    </View>
                    <View
                      style={[
                        styles.ticketStatus,
                        {
                          backgroundColor:
                            ticket.status === "resolved" ||
                            ticket.status === "closed"
                              ? colors.disabledBackground
                              : colors.background,
                          borderColor: colors.divider,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.ticketStatusText,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {statusLabel(ticket.status)}
                      </Text>
                    </View>
                  </View>
                ))
              : null}

            {tickets.length > 0 ? (
              <Pressable
                onPress={loadTickets}
                style={styles.refreshTicketsButton}
              >
                <Ionicons
                  name="refresh-outline"
                  size={17}
                  color={colors.primary}
                />
                <Text
                  style={[styles.refreshTicketsText, { color: colors.primary }]}
                >
                  Refresh requests
                </Text>
              </Pressable>
            ) : null}
          </View>

          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            SAFETY
          </Text>

          <Pressable
            onPress={() => setActiveArticleId("safety")}
            style={[
              styles.safetyCard,
              { backgroundColor: colors.surface, borderColor: colors.divider },
            ]}
          >
            <View
              style={[
                styles.safetyIconContainer,
                { backgroundColor: colors.disabledBackground },
              ]}
            >
              <Ionicons
                name="shield-checkmark-outline"
                size={22}
                color={colors.primary}
              />
            </View>
            <View style={styles.safetyTextContainer}>
              <Text style={[styles.safetyTitle, { color: colors.textPrimary }]}>
                Safety & Reporting
              </Text>
              <Text
                numberOfLines={2}
                style={[
                  styles.safetyDescription,
                  { color: colors.textSecondary },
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
          </Pressable>

          <Pressable
            onPress={() => setActiveArticleId("guidelines")}
            style={[
              styles.guidelineRow,
              { backgroundColor: colors.surface, borderColor: colors.divider },
            ]}
          >
            <Ionicons
              name="people-outline"
              size={20}
              color={colors.textPrimary}
            />
            <Text style={[styles.guidelineText, { color: colors.textPrimary }]}>
              Community Guidelines
            </Text>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={colors.textSecondary}
            />
          </Pressable>

          <View style={styles.footer}>
            <Text style={[styles.footerBrand, { color: colors.disabledText }]}>
              1Go
            </Text>
            <Text style={[styles.footerText, { color: colors.disabledText }]}>
              Help & Support
            </Text>
            <Text
              style={[styles.footerVersion, { color: colors.disabledText }]}
            >
              Version 1.0.0
            </Text>
          </View>
        </ScrollView>

        <Modal
          visible={ticketVisible}
          transparent
          animationType="slide"
          onRequestClose={() => !ticketSubmitting && setTicketVisible(false)}
        >
          <KeyboardAvoidingView
            style={styles.modalRoot}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
          >
            <Pressable
              style={styles.modalBackdrop}
              onPress={() => !ticketSubmitting && setTicketVisible(false)}
            />

            <View
              style={[styles.ticketSheet, { backgroundColor: colors.surface }]}
            >
              <View style={styles.sheetHeader}>
                <View>
                  <Text
                    style={[styles.sheetTitle, { color: colors.textPrimary }]}
                  >
                    Create support request
                  </Text>
                  <Text
                    style={[
                      styles.sheetSubtitle,
                      { color: colors.textSecondary },
                    ]}
                  >
                    Tell us what you need help with.
                  </Text>
                </View>
                <Pressable
                  hitSlop={8}
                  disabled={ticketSubmitting}
                  onPress={() => setTicketVisible(false)}
                >
                  <Ionicons
                    name="close"
                    size={24}
                    color={colors.textSecondary}
                  />
                </Pressable>
              </View>

              <ScrollView
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.ticketForm}
              >
                <Text
                  style={[styles.formLabel, { color: colors.textSecondary }]}
                >
                  CATEGORY
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.categoryRow}
                >
                  {TICKET_CATEGORIES.map((item) => {
                    const selected = item.key === ticketCategory;
                    return (
                      <Pressable
                        key={item.key}
                        onPress={() => setTicketCategory(item.key)}
                        style={[
                          styles.categoryChip,
                          {
                            backgroundColor: selected
                              ? colors.primary
                              : colors.background,
                            borderColor: selected
                              ? colors.primary
                              : colors.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.categoryChipText,
                            {
                              color: selected
                                ? "#FFFFFF"
                                : colors.textSecondary,
                            },
                          ]}
                        >
                          {item.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                <Text
                  style={[styles.formLabel, { color: colors.textSecondary }]}
                >
                  SUBJECT
                </Text>
                <TextInput
                  value={ticketSubject}
                  onChangeText={setTicketSubject}
                  placeholder="What do you need help with?"
                  placeholderTextColor={colors.disabledText}
                  maxLength={120}
                  style={[
                    styles.formInput,
                    {
                      color: colors.textPrimary,
                      backgroundColor: colors.background,
                      borderColor: colors.inputBorder,
                    },
                  ]}
                />

                <Text
                  style={[styles.formLabel, { color: colors.textSecondary }]}
                >
                  DESCRIPTION
                </Text>
                <TextInput
                  value={ticketDescription}
                  onChangeText={setTicketDescription}
                  placeholder="Describe what happened, what you expected and any useful details."
                  placeholderTextColor={colors.disabledText}
                  multiline
                  textAlignVertical="top"
                  maxLength={4000}
                  style={[
                    styles.formTextArea,
                    {
                      color: colors.textPrimary,
                      backgroundColor: colors.background,
                      borderColor: colors.inputBorder,
                    },
                  ]}
                />

                <Pressable
                  disabled={ticketSubmitting}
                  onPress={() => void submitTicket()}
                  style={[
                    styles.submitTicketButton,
                    {
                      backgroundColor: colors.primary,
                      opacity: ticketSubmitting ? 0.7 : 1,
                    },
                  ]}
                >
                  {ticketSubmitting ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <>
                      <Ionicons name="send-outline" size={18} color="#FFFFFF" />
                      <Text style={styles.submitTicketButtonText}>
                        Submit request
                      </Text>
                    </>
                  )}
                </Pressable>

                <Text
                  style={[
                    styles.ticketPrivacyText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Your request is associated with your 1Go account so support
                  can follow up on it.
                </Text>
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  screen: { flex: 1 },
  header: {
    minHeight: 62,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
  },
  headerButton: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "700",
  },
  headerSpacer: { width: 42, height: 42 },
  scrollView: { flex: 1 },
  contentContainer: { paddingTop: 24, paddingBottom: 40 },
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
  introTitle: { marginTop: 12, fontSize: 20, fontWeight: "700" },
  introDescription: {
    marginTop: 6,
    maxWidth: 340,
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
  searchInput: { flex: 1, height: 46, marginLeft: 9, fontSize: 14 },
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
  supportGrid: { flexDirection: "row", gap: 10 },
  supportCard: {
    flex: 1,
    minHeight: 150,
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
  supportTitle: { marginTop: 11, fontSize: 14, fontWeight: "700" },
  supportDescription: { marginTop: 5, fontSize: 11, lineHeight: 16 },
  topicList: { gap: 9 },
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
  topicTextContainer: { flex: 1, marginLeft: 13, marginRight: 8 },
  topicTitle: { fontSize: 14, fontWeight: "700" },
  topicDescription: { marginTop: 3, fontSize: 11, lineHeight: 16 },
  emptyState: {
    minHeight: 125,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  emptyTitle: { marginTop: 9, fontSize: 14, fontWeight: "700" },
  emptyDescription: { marginTop: 4, fontSize: 11 },
  faqContainer: { borderRadius: 16, borderWidth: 1, overflow: "hidden" },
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
    fontWeight: "600",
  },
  faqAnswerWrap: { paddingHorizontal: 14, paddingBottom: 14 },
  faqAnswer: { fontSize: 12, lineHeight: 19 },
  ticketsContainer: { borderRadius: 16, borderWidth: 1, overflow: "hidden" },
  ticketsEmpty: {
    alignItems: "center",
    paddingHorizontal: 24,
    paddingVertical: 22,
  },
  ticketsEmptyTitle: { marginTop: 9, fontSize: 14, fontWeight: "700" },
  ticketsEmptyDescription: {
    marginTop: 4,
    textAlign: "center",
    fontSize: 11,
    lineHeight: 16,
  },
  ticketsLoading: { paddingVertical: 20, alignItems: "center" },
  smallPrimaryButton: {
    marginTop: 14,
    borderRadius: 11,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  smallPrimaryButtonText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  ticketRow: {
    paddingHorizontal: 14,
    paddingVertical: 13,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  ticketMain: { flex: 1 },
  ticketNumber: { fontSize: 11, fontWeight: "700" },
  ticketSubject: {
    marginTop: 3,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "700",
  },
  ticketMeta: { marginTop: 4, fontSize: 10, lineHeight: 14 },
  ticketResponse: { marginTop: 6, fontSize: 11, lineHeight: 16 },
  ticketStatus: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  ticketStatusText: { fontSize: 10, fontWeight: "700" },
  refreshTicketsButton: {
    minHeight: 46,
    borderTopWidth: 1,
    borderTopColor: "transparent",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
  },
  refreshTicketsText: { fontSize: 12, fontWeight: "700" },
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
  safetyTextContainer: { flex: 1, marginLeft: 13, marginRight: 8 },
  safetyTitle: { fontSize: 14, fontWeight: "700" },
  safetyDescription: { marginTop: 3, fontSize: 11, lineHeight: 16 },
  guidelineRow: {
    minHeight: 58,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    marginTop: 9,
    flexDirection: "row",
    alignItems: "center",
  },
  guidelineText: { flex: 1, marginLeft: 12, fontSize: 13, fontWeight: "600" },
  footer: { alignItems: "center", marginTop: 30 },
  footerBrand: { fontSize: 12, fontWeight: "700" },
  footerText: { marginTop: 3, fontSize: 10 },
  footerVersion: { marginTop: 2, fontSize: 10 },
  articleContainer: { paddingTop: 20, paddingBottom: 42 },
  articleIntroCard: { borderRadius: 18, borderWidth: 1, padding: 16 },
  articleIcon: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  articleTitle: { marginTop: 13, fontSize: 20, fontWeight: "700" },
  articleDescription: { marginTop: 6, fontSize: 13, lineHeight: 19 },
  articleSection: { marginTop: 22 },
  articleHeading: { fontSize: 15, fontWeight: "700", lineHeight: 21 },
  articleBody: { marginTop: 7, fontSize: 13, lineHeight: 21 },
  bulletRow: { marginTop: 8, flexDirection: "row", alignItems: "flex-start" },
  bulletDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 8,
    marginRight: 10,
  },
  articleAction: {
    marginTop: 24,
    minHeight: 48,
    borderRadius: 13,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  articleActionText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.42)" },
  ticketSheet: {
    maxHeight: "88%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  sheetTitle: { fontSize: 18, fontWeight: "700" },
  sheetSubtitle: { marginTop: 4, fontSize: 12, lineHeight: 17 },
  ticketForm: { paddingTop: 20, paddingBottom: 16 },
  formLabel: {
    marginTop: 14,
    marginBottom: 8,
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.7,
  },
  categoryRow: { gap: 8, paddingRight: 8 },
  categoryChip: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  categoryChipText: { fontSize: 11, fontWeight: "700" },
  formInput: {
    minHeight: 46,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 13,
    fontSize: 13,
  },
  formTextArea: {
    minHeight: 130,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 12,
    fontSize: 13,
    lineHeight: 20,
  },
  submitTicketButton: {
    marginTop: 20,
    minHeight: 50,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  submitTicketButtonText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  ticketPrivacyText: {
    marginTop: 10,
    textAlign: "center",
    fontSize: 10,
    lineHeight: 15,
  },
});
