// import React, { useState } from "react";
// import { Text } from "react-native";
// import { useLocalSearchParams, router } from "expo-router";

// import { useAuth, useAppTheme } from "@/features/auth/AuthProvider";
// import {
//   getRouteAfterAuthentication,
//   signInWithEmailPassword,
// } from "../../features/auth/authFlow";
// import {
//   AuthButton,
//   AuthInput,
//   AuthScreenLayout,
//   AuthTextAction,
//   PasswordVisibilityButton,
// } from "../../components/auth/AuthScreenLayout";

// export default function LoginScreen() {
//   const params = useLocalSearchParams<{ email?: string | string[] }>();
//   const emailValue = Array.isArray(params.email)
//     ? params.email[0]
//     : params.email;
//   const email = (emailValue || "").trim().toLowerCase();

//   const { colors } = useAppTheme();
//   const { refreshSession } = useAuth();

//   const [password, setPassword] = useState("");
//   const [showPassword, setShowPassword] = useState(false);
//   const [busy, setBusy] = useState(false);
//   const [error, setError] = useState("");

//   const handleLogin = async () => {
//     if (!email || !password || busy) return;
//     setBusy(true);
//     setError("");

//     try {
//       await signInWithEmailPassword(email, password);
//       await refreshSession();
//       const destination = await getRouteAfterAuthentication(null);
//       router.replace(destination as never);
//     } catch (caught) {
//       setError(
//         caught instanceof Error
//           ? caught.message
//           : "We couldn't sign you in. Please try again.",
//       );
//     } finally {
//       setBusy(false);
//     }
//   };

//   return (
//     <AuthScreenLayout
//       title="Welcome back"
//       subtitle="Enter your password to continue to your 1Go account."
//       email={email}
//     >
//       {!email ? (
//         <Text style={{ color: colors.warning, fontSize: 13, lineHeight: 19 }}>
//           No email address was provided. Go back and enter your email again.
//         </Text>
//       ) : null}

//       <AuthInput
//         label="Password"
//         value={password}
//         onChangeText={(value) => {
//           setPassword(value);
//           if (error) setError("");
//         }}
//         placeholder="Enter your password"
//         secureTextEntry={!showPassword}
//         autoCapitalize="none"
//         autoCorrect={false}
//         autoComplete="current-password"
//         textContentType="password"
//         returnKeyType="go"
//         onSubmitEditing={() => void handleLogin()}
//         colors={colors}
//         error={error}
//         trailing={
//           <PasswordVisibilityButton
//             visible={showPassword}
//             onPress={() => setShowPassword((value) => !value)}
//             colors={colors}
//           />
//         }
//       />

//       <AuthTextAction
//         label="Forgot password?"
//         colors={colors}
//         onPress={() =>
//           router.push({
//             pathname: "/(auth)/forgot-password",
//             params: { email },
//           })
//         }
//         disabled={!email || busy}
//       />

//       <AuthButton
//         label="Log In"
//         busyLabel="Signing in..."
//         busy={busy}
//         disabled={!email || !password}
//         onPress={() => void handleLogin()}
//         colors={colors}
//       />

//       <AuthTextAction
//         label="Use a different email"
//         colors={colors}
//         onPress={() => router.replace("/(auth)/email")}
//         disabled={busy}
//       />
//     </AuthScreenLayout>
//   );
// }
