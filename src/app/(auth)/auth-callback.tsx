// import React, { useEffect, useState } from "react";
// import {
//   ActivityIndicator,
//   StyleSheet,
//   Text,
//   useColorScheme,
//   View,
// } from "react-native";
// import { SafeAreaView } from "react-native-safe-area-context";
// import { router, useLocalSearchParams } from "expo-router";

// import { supabase } from "@/lib/supabase";
// import { themes } from "@/theme/colors";

// const electricAzure = themes.electricAzure;

// export default function AuthCallbackScreen() {
//   const colorScheme = useColorScheme();

//   const colors =
//     colorScheme === "dark" ? electricAzure.dark : electricAzure.light;

//   const params = useLocalSearchParams<{
//     code?: string;
//   }>();

//   const [errorMessage, setErrorMessage] = useState<string | null>(null);

//   useEffect(() => {
//     let mounted = true;

//     async function completeAuthentication() {
//       if (!params.code) {
//         if (mounted) {
//           setErrorMessage("The sign-in link is missing or has expired.");
//         }

//         return;
//       }

//       const { error } = await supabase.auth.exchangeCodeForSession(params.code);

//       if (error) {
//         if (mounted) {
//           setErrorMessage(error.message);
//         }

//         return;
//       }

//       if (mounted) {
//         router.replace("/(auth)/onboarding/name");
//       }
//     }

//     void completeAuthentication();

//     return () => {
//       mounted = false;
//     };
//   }, [params.code]);

//   return (
//     <SafeAreaView
//       style={[
//         styles.safeArea,
//         {
//           backgroundColor: colors.background,
//         },
//       ]}
//     >
//       <View style={styles.container}>
//         {errorMessage ? (
//           <>
//             <Text
//               style={[
//                 styles.title,
//                 {
//                   color: colors.textPrimary,
//                 },
//               ]}
//             >
//               Sign-in failed
//             </Text>

//             <Text
//               style={[
//                 styles.message,
//                 {
//                   color: colors.textSecondary,
//                 },
//               ]}
//             >
//               {errorMessage}
//             </Text>
//           </>
//         ) : (
//           <>
//             <ActivityIndicator size="large" color={colors.primary} />

//             <Text
//               style={[
//                 styles.title,
//                 {
//                   color: colors.textPrimary,
//                 },
//               ]}
//             >
//               Signing you in...
//             </Text>

//             <Text
//               style={[
//                 styles.message,
//                 {
//                   color: colors.textSecondary,
//                 },
//               ]}
//             >
//               Please wait while we securely finish your authentication.
//             </Text>
//           </>
//         )}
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
//     alignItems: "center",
//     justifyContent: "center",
//     paddingHorizontal: 28,
//   },

//   title: {
//     marginTop: 20,
//     textAlign: "center",
//     fontSize: 25,
//     lineHeight: 32,
//     fontWeight: "900",
//   },

//   message: {
//     marginTop: 10,
//     textAlign: "center",
//     fontSize: 14,
//     lineHeight: 21,
//     fontWeight: "500",
//   },
// });
