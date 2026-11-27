import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppTheme } from "@/features/auth/AuthProvider";
import CreateSheet from "@/components/create/CreateSheet";

type NavItem = {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon?: keyof typeof Ionicons.glyphMap;
  route?: string;
};

type BottomNavContextValue = {
  visible: boolean;
  setVisible: (visible: boolean) => void;
};

const BottomNavContext = createContext<BottomNavContextValue | null>(null);

export function BottomNavProvider({ children }: { children: React.ReactNode }) {
  const [visible, setVisibleState] = useState(true);

  const setVisible = useCallback((nextVisible: boolean) => {
    setVisibleState(nextVisible);
  }, []);

  return (
    <BottomNavContext.Provider value={{ visible, setVisible }}>
      {children}
    </BottomNavContext.Provider>
  );
}

export function useBottomNav() {
  const context = useContext(BottomNavContext);

  if (!context) {
    throw new Error("useBottomNav must be used inside BottomNavProvider.");
  }

  return context;
}

const NAV_ITEMS: NavItem[] = [
  {
    key: "messages",
    label: "Messages",
    icon: "chatbubbles-outline",
    activeIcon: "chatbubbles",
    route: "/(app)/(tabs)/messages",
  },
  {
    key: "discover",
    label: "Discover",
    icon: "compass-outline",
    activeIcon: "compass",
    route: "/(app)/(tabs)/discover",
  },
  {
    key: "create",
    label: "Create",
    icon: "add",
  },
  {
    key: "for-you",
    label: "For You",
    icon: "home-outline",
    activeIcon: "home",
    route: "/(app)/(tabs)/for-you",
  },
  {
    key: "profile",
    label: "Profile",
    icon: "person-outline",
    activeIcon: "person",
    route: "/(app)/(tabs)/profile",
  },
];

function getActiveKey(pathname: string): string {
  if (pathname.includes("/messages")) {
    return "messages";
  }

  if (pathname.includes("/discover") || pathname.includes("/explore")) {
    return "discover";
  }

  if (pathname.includes("/for-you")) {
    return "for-you";
  }

  if (pathname.includes("/profile")) {
    return "profile";
  }

  return "";
}

const NAV_HEIGHT = 56;

export default function AppBottomNav() {
  const { colors } = useAppTheme();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();

  const { visible } = useBottomNav();

  const activeKey = getActiveKey(pathname);
  const [createSheetVisible, setCreateSheetVisible] = useState(false);

  const totalHeight = NAV_HEIGHT + Math.max(insets.bottom, 0);

  const animatedHeight = useRef(new Animated.Value(totalHeight)).current;

  useEffect(() => {
    animatedHeight.setValue(visible ? totalHeight : 0);

    Animated.timing(animatedHeight, {
      toValue: visible ? totalHeight : 0,
      duration: 220,
      useNativeDriver: false,
    }).start();
  }, [visible, totalHeight, animatedHeight]);

  const handlePress = (item: NavItem) => {
    if (item.key === "create") {
      setCreateSheetVisible(true);
      return;
    }

    if (!item.route) {
      return;
    }

    router.push(item.route as never);
  };

  const handleCreatePost = () => {
    router.push("/(app)/create-post" as never);
  };

  const handleCreateRoom = () => {
    router.push("/(app)/create-room" as never);
  };

  const handleCreateOrganization = () => {
    router.push("/(app)/create-organization" as never);
  };

  return (
    <>
      <Animated.View
        style={[
          styles.wrapper,
          {
            height: animatedHeight,
            backgroundColor: colors.surface,
          },
        ]}
        pointerEvents={visible ? "auto" : "none"}
      >
        <View
          style={[
            styles.navigation,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.divider,
              paddingBottom: Math.max(insets.bottom, 0),
            },
          ]}
        >
          <View style={styles.navContent}>
            {NAV_ITEMS.map((item) => {
              const active = activeKey === item.key;

              if (item.key === "create") {
                return (
                  <View key={item.key} style={styles.createSlot}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Create"
                      onPress={() => handlePress(item)}
                      style={({ pressed }) => [
                        styles.createButton,
                        {
                          backgroundColor: colors.primary,
                          opacity: pressed ? 0.82 : 1,
                        },
                      ]}
                    >
                      <Ionicons name="add" size={22} color="#FFFFFF" />
                    </Pressable>
                  </View>
                );
              }

              return (
                <Pressable
                  key={item.key}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  accessibilityState={{ selected: active }}
                  onPress={() => handlePress(item)}
                  style={styles.item}
                >
                  <Ionicons
                    name={active ? (item.activeIcon ?? item.icon) : item.icon}
                    size={19}
                    color={active ? colors.primary : colors.textPrimary}
                  />

                  <Text
                    style={[
                      styles.label,
                      {
                        color: active ? colors.primary : colors.textSecondary,
                      },
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </Animated.View>

      <CreateSheet
        visible={createSheetVisible}
        onClose={() => setCreateSheetVisible(false)}
        onCreatePost={handleCreatePost}
        onCreateRoom={handleCreateRoom}
        onCreateOrganization={handleCreateOrganization}
      />
    </>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: "100%",
    overflow: "hidden",
  },

  navigation: {
    width: "100%",
    borderTopWidth: 1,
  },

  navContent: {
    height: NAV_HEIGHT,
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 2,
  },

  item: {
    flex: 1,
    height: NAV_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
  },

  label: {
    marginTop: 2,
    fontSize: 9,
    lineHeight: 12,
    fontWeight: "700",
  },

  createSlot: {
    flex: 1,
    height: NAV_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
  },

  createButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
});
