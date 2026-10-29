import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, useColorScheme, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";

type Row = Record<string, any>;
type TabKey = "reports" | "joins" | "history";

export default function RoomModerationScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const roomId = Array.isArray(params.id) ? params.id[0] || "" : params.id || "";
  const scheme = useColorScheme();
  const colors: ThemeColors = scheme === "dark" ? themes.electricAzure.dark : themes.electricAzure.light;
  const [tab, setTab] = useState<TabKey>("reports");
  const [roomName, setRoomName] = useState("Room moderation");
  const [reports, setReports] = useState<Row[]>([]);
  const [requests, setRequests] = useState<Row[]>([]);
  const [history, setHistory] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [profileLabels, setProfileLabels] = useState<Record<string, string>>({});
  const [messagePreviews, setMessagePreviews] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!roomId) { setLoading(false); return; }
    setLoading(true);
    try {
      const { data: authData } = await supabase.auth.getUser();
      const userId = authData.user?.id;
      if (!userId) throw new Error("Sign in to manage this room.");
      const [{ data: room, error: roomError }, { data: member, error: memberError }] = await Promise.all([
        supabase.from("rooms").select("name,creator_id").eq("id", roomId).maybeSingle(),
        supabase.from("room_members").select("role,status").eq("room_id", roomId).eq("user_id", userId).maybeSingle(),
      ]);
      if (roomError) throw roomError;
      if (memberError) throw memberError;
      const activeMember = (member as any)?.status == null || ["active", "muted"].includes(String((member as any)?.status));
      const allowed = String((room as any)?.creator_id || "") === userId || (["admin", "moderator", "owner"].includes(String((member as any)?.role || "")) && activeMember);
      setCanManage(allowed);
      setRoomName(String((room as any)?.name || "Room moderation"));
      if (!allowed) {
        setReports([]); setRequests([]); setHistory([]);
        return;
      }
      const [reportResult, joinResult, auditResult] = await Promise.all([
        (supabase as any).from("room_message_reports").select("*").eq("room_id", roomId).order("created_at", { ascending: false }).limit(100),
        (supabase as any).from("room_join_requests").select("*").eq("room_id", roomId).order("requested_at", { ascending: false }).limit(100),
        (supabase as any).from("room_admin_audit_log").select("*").eq("room_id", roomId).order("created_at", { ascending: false }).limit(100),
      ]);
      if (reportResult.error) throw reportResult.error;
      if (joinResult.error) throw joinResult.error;
      if (auditResult.error) throw auditResult.error;
      const nextReports = (reportResult.data || []) as Row[];
      const nextRequests = (joinResult.data || []) as Row[];
      const nextHistory = (auditResult.data || []) as Row[];
      setReports(nextReports);
      setRequests(nextRequests);
      setHistory(nextHistory);

      const profileIds = [...new Set([
        ...nextReports.flatMap(row => [row.reporter_id, row.reported_user_id]),
        ...nextRequests.map(row => row.user_id),
        ...nextHistory.flatMap(row => [row.actor_id, row.target_user_id]),
      ].filter((value): value is string => typeof value === "string" && value.length > 0))];
      const messageIds = [...new Set(nextReports.map(row => row.message_id).filter((value): value is string => typeof value === "string" && value.length > 0))];
      if (profileIds.length) {
        const { data: profiles } = await supabase.from("profiles").select("id,display_name,username").in("id", profileIds);
        const labels: Record<string, string> = {};
        for (const profile of (profiles || []) as any[]) {
          labels[String(profile.id)] = String(profile.display_name || profile.username || String(profile.id).slice(0, 8));
        }
        setProfileLabels(labels);
      } else setProfileLabels({});
      if (messageIds.length) {
        const { data: messages } = await (supabase as any).from("room_messages").select("id,message_body,message_type,admin_deleted_at").in("id", messageIds);
        const previews: Record<string, string> = {};
        for (const message of (messages || []) as any[]) {
          if (message.admin_deleted_at) previews[String(message.id)] = "Message deleted by admin";
          else if (String(message.message_type || "text") !== "text") previews[String(message.id)] = `[${String(message.message_type || "media")} message]`;
          else previews[String(message.id)] = String(message.message_body || "[Empty message]").replace(/^\u20631GO_META:[^\u2063]*\u2063/, "").slice(0, 240);
        }
        setMessagePreviews(previews);
      } else setMessagePreviews({});
    } catch (error) {
      Alert.alert("Could not load moderation", error instanceof Error ? error.message : "Please try again.");
    } finally { setLoading(false); }
  }, [roomId]);

  useEffect(() => { void load(); }, [load]);

  const reviewReport = useCallback(async (report: Row, status: "reviewing" | "actioned" | "dismissed") => {
    const label = status === "actioned" ? "Mark as actioned" : status === "dismissed" ? "Dismiss report" : "Mark as reviewing";
    Alert.alert(label, `Update report ${String(report.id).slice(0, 8)}?`, [
      { text: "Cancel", style: "cancel" },
      { text: "Confirm", onPress: async () => {
        setBusyId(String(report.id));
        try {
          const { error } = await (supabase as any).rpc("review_room_report", { p_report_id: report.id, p_status: status, p_note: null });
          if (error) throw error;
          await load();
        } catch (error) { Alert.alert("Report not updated", error instanceof Error ? error.message : "Please try again."); }
        finally { setBusyId(null); }
      } },
    ]);
  }, [load]);

  const reviewJoin = useCallback(async (request: Row, approve: boolean) => {
    Alert.alert(approve ? "Approve join request?" : "Reject join request?", "The member will be notified in the room's membership state.", [
      { text: "Cancel", style: "cancel" },
      { text: approve ? "Approve" : "Reject", onPress: async () => {
        setBusyId(String(request.id));
        try {
          const { error } = await (supabase as any).rpc("review_room_join_request", { p_request_id: request.id, p_approve: approve, p_note: null });
          if (error) throw error;
          await load();
        } catch (error) { Alert.alert("Request not updated", error instanceof Error ? error.message : "Please try again."); }
        finally { setBusyId(null); }
      } },
    ]);
  }, [load]);

  const visibleReports = reports.filter(row => row.status === "pending" || row.status === "reviewing");
  const visibleRequests = requests.filter(row => row.status === "pending");

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { borderBottomColor: colors.divider }]}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.back}><Ionicons name="chevron-back" size={24} color={colors.textPrimary} /></Pressable>
        <View style={{ flex: 1 }}><Text style={[styles.title, { color: colors.textPrimary }]}>Moderation centre</Text><Text style={[styles.subtitle, { color: colors.textSecondary }]} numberOfLines={1}>{roomName}</Text></View>
        <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.back}><Ionicons name="refresh-outline" size={21} color={colors.textPrimary} /></Pressable>
      </View>
      <View style={[styles.tabs, { borderBottomColor: colors.divider }]}>
        {([['reports', `Reports${visibleReports.length ? ` (${visibleReports.length})` : ''}`], ['joins', `Join requests${visibleRequests.length ? ` (${visibleRequests.length})` : ''}`], ['history', 'Action history']] as [TabKey, string][]).map(([key, label]) => (
          <Pressable key={key} onPress={() => setTab(key)} style={[styles.tab, tab === key && { borderBottomColor: colors.primary, borderBottomWidth: 2 }]}><Text style={[styles.tabText, { color: tab === key ? colors.primary : colors.textSecondary }]}>{label}</Text></Pressable>
        ))}
      </View>
      {loading ? <View style={styles.center}><ActivityIndicator color={colors.primary} /></View> : !canManage ? (
        <View style={styles.center}><Ionicons name="shield-outline" size={34} color={colors.textSecondary} /><Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>Admin access required</Text><Text style={[styles.emptyText, { color: colors.textSecondary }]}>Only this room's admins can access its moderation queue.</Text></View>
      ) : (
        <ScrollView contentContainerStyle={styles.list}>
          {tab === "reports" ? (visibleReports.length ? visibleReports.map(report => (
            <View key={report.id} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.divider }]}>
              <View style={styles.cardTop}><Text style={[styles.cardTitle, { color: colors.textPrimary }]}>{String(report.reason || "Reported content").replace(/_/g, " ")}</Text><Text style={[styles.status, { color: colors.primary }]}>{report.status}</Text></View>
              <Text style={[styles.body, { color: colors.textSecondary }]}>Reporter: {profileLabels[String(report.reporter_id || "")] || String(report.reporter_id || "unknown").slice(0, 8)} · Reported member: {report.reported_user_id ? (profileLabels[String(report.reported_user_id)] || String(report.reported_user_id).slice(0, 8)) : "not specified"}</Text>
              {report.message_id ? <><Text style={[styles.body, { color: colors.textSecondary }]}>Reported message: {messagePreviews[String(report.message_id)] || "Message unavailable"}</Text><Text style={[styles.body, { color: colors.textSecondary }]}>Message ID: {String(report.message_id).slice(0, 8)}</Text></> : null}
              {report.details ? <Text style={[styles.note, { color: colors.textPrimary }]}>{String(report.details)}</Text> : null}
              <Text style={[styles.time, { color: colors.textSecondary }]}>{new Date(report.created_at).toLocaleString()}</Text>
              <View style={styles.actions}>
                <ActionButton title="Reviewing" disabled={busyId === String(report.id)} color={colors.primary} onPress={() => void reviewReport(report, "reviewing")} />
                <ActionButton title="Actioned" disabled={busyId === String(report.id)} color="#16A34A" onPress={() => void reviewReport(report, "actioned")} />
                <ActionButton title="Dismiss" disabled={busyId === String(report.id)} color={colors.textSecondary} onPress={() => void reviewReport(report, "dismissed")} />
              </View>
            </View>
          )) : <Empty text="No reports waiting for review." colors={colors} />) : null}
          {tab === "joins" ? (visibleRequests.length ? visibleRequests.map(request => (
            <View key={request.id} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.divider }]}>
              <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Join request</Text><Text style={[styles.body, { color: colors.textSecondary }]}>User: {profileLabels[String(request.user_id || "")] || String(request.user_id || "unknown").slice(0, 8)}</Text><Text style={[styles.time, { color: colors.textSecondary }]}>{new Date(request.requested_at).toLocaleString()}</Text>
              <View style={styles.actions}><ActionButton title="Approve" disabled={busyId === String(request.id)} color="#16A34A" onPress={() => void reviewJoin(request, true)} /><ActionButton title="Reject" disabled={busyId === String(request.id)} color="#DC2626" onPress={() => void reviewJoin(request, false)} /></View>
            </View>
          )) : <Empty text="No pending join requests." colors={colors} />) : null}
          {tab === "history" ? (history.length ? history.map(entry => (
            <View key={entry.id} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.divider }]}>
              <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>{String(entry.action || "Admin action").replace(/_/g, " ")}</Text>
              <Text style={[styles.body, { color: colors.textSecondary }]}>By: {entry.actor_id ? (profileLabels[String(entry.actor_id)] || String(entry.actor_id).slice(0, 8)) : "system"}{entry.target_user_id ? ` · Target: ${profileLabels[String(entry.target_user_id)] || String(entry.target_user_id).slice(0, 8)}` : ""}</Text>
              {entry.message_id ? <Text style={[styles.body, { color: colors.textSecondary }]}>Message: {String(entry.message_id).slice(0, 8)}</Text> : null}
              <Text style={[styles.time, { color: colors.textSecondary }]}>{new Date(entry.created_at).toLocaleString()}</Text>
              {entry.details && Object.keys(entry.details).length ? <Text style={[styles.note, { color: colors.textSecondary }]}>{JSON.stringify(entry.details)}</Text> : null}
            </View>
          )) : <Empty text="No admin actions have been recorded yet." colors={colors} />) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function ActionButton({ title, onPress, color, disabled }: { title: string; onPress: () => void; color: string; disabled: boolean }) {
  return <Pressable disabled={disabled} onPress={onPress} style={[styles.actionButton, { borderColor: color, opacity: disabled ? 0.5 : 1 }]}><Text style={[styles.actionText, { color }]}>{title}</Text></Pressable>;
}
function Empty({ text, colors }: { text: string; colors: ThemeColors }) { return <View style={styles.empty}><Ionicons name="checkmark-circle-outline" size={28} color={colors.textSecondary} /><Text style={[styles.emptyText, { color: colors.textSecondary }]}>{text}</Text></View>; }
const styles = StyleSheet.create({
  safe: { flex: 1 }, header: { minHeight: 64, flexDirection: "row", alignItems: "center", paddingHorizontal: 12, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 }, back: { width: 38, height: 40, justifyContent: "center", alignItems: "center" }, title: { fontSize: 18, fontWeight: "700" }, subtitle: { fontSize: 12, marginTop: 2 }, tabs: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth }, tab: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 }, tabText: { fontSize: 12, fontWeight: "700" }, list: { padding: 14, gap: 12, paddingBottom: 32 }, card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 }, cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }, cardTitle: { fontSize: 15, fontWeight: "700", flex: 1, textTransform: "capitalize" }, status: { fontSize: 11, fontWeight: "700", textTransform: "capitalize" }, body: { fontSize: 13, lineHeight: 19 }, note: { fontSize: 13, lineHeight: 19, marginTop: 3 }, time: { fontSize: 11 }, actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 5 }, actionButton: { minHeight: 36, paddingHorizontal: 12, justifyContent: "center", borderWidth: 1, borderRadius: 9 }, actionText: { fontSize: 12, fontWeight: "700" }, center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 10 }, empty: { alignItems: "center", paddingVertical: 32, gap: 8 }, emptyTitle: { fontSize: 16, fontWeight: "700" }, emptyText: { textAlign: "center", fontSize: 13, lineHeight: 19 },
});
