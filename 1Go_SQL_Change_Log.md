# 1Go SQL Change Log

Last updated: 2026-10-28

Purpose: Keep a single reference for SQL migrations used or prepared for 1Go, so future screens reuse existing tables and policies and do not add duplicate or conflicting schema changes.

## Rule for future work

Before creating or editing a screen that depends on Supabase, check this log and the listed SQL/schema files first. Record every new SQL migration here, including its filename, reason, objects changed, dependencies, whether it was actually run in Supabase, and any verification result. Never state that a migration was applied unless the user confirms it or there is direct confirmation from the database.

## SQL files in the project library

### `1Go_Social_Notifications_Migration.sql`
- **Purpose:** Create in-app activity-notification records from database events.
- **Objects:** Defines helper/function logic and triggers for post likes (`post_reactions`), comment/reply activity (`comments`), new follows (`user_follows`), and conditionally comment likes when the project has a compatible `comment_reactions` table.
- **Notification table:** `public.notifications`; its exact column layout is handled dynamically by the migration because the schema export did not confirm every column.
- **Status:** Prepared and delivered to the user on 2026-10-26. **A run was attempted but failed with PostgreSQL error `42883`** (reported helper-function signature mismatch). Use `1Go_Social_Notifications_Migration_Fixed.sql` instead; success is not confirmed until the full corrected migration runs and is tested.


### `1Go_Social_Notifications_Migration_Fixed.sql`
- **Purpose:** Corrected rerunnable version of the social-notifications migration after PostgreSQL error `42883` reported an attempt to call `_1go_create_social_notification` with nine arguments while only the ten-argument helper was defined.
- **Objects:** Includes the original notification helper and triggers, plus a nine-argument compatibility overload that infers `entity_type` (`profile` for follows, `comment` when a comment ID is present, otherwise `post`) and delegates to the canonical ten-argument helper. Revokes direct client execution of both helper signatures.
- **Usage:** Run this **entire file from the first line through `COMMIT;`**, not only the trigger-attachment section. It replaces the previous social-notifications migration as the recommended script to run.
- **Status:** Prepared as a correction after the reported SQL error. **Not yet confirmed successful in Supabase**; run and verify with a post/comment/like/follow test.

### `1Go_private_chat_fixes.sql`
- **Purpose:** Private-chat reliability and feature support.
- **Objects:** Adds/updates the sender update policy for `public.private_messages`; block-read policy for `public.user_blocks`; `public.private_call_requests` table/indexes/RLS policies/timestamp trigger; `public.private_chat_reports` table/indexes/RLS policies/timestamp trigger; `public.private_message_reactions` table/indexes/RLS policies/replica identity/realtime support; and `public.conversation_preferences` plus index/RLS/timestamp trigger.
- **Status:** Existing SQL file found in the project Library. Whether it has been run in the live Supabase project is **not verified**.

### `1go_message_preferences.sql`
- **Purpose:** Per-user archive/favourite/removed state for the Messages screen.
- **Objects:** Creates `public.conversation_preferences`, index `conversation_preferences_user_filter_idx`, its RLS policy `conversation_preferences_own`, and timestamp trigger `conversation_preferences_set_updated_at`.
- **Status:** Existing SQL file found in the project Library. Whether it has been run in the live Supabase project is **not verified**.
- **Dependency/overlap note:** This overlaps with the `conversation_preferences` section in `1Go_private_chat_fixes.sql`. Inspect existing database state before running either file; do not add duplicate policies/triggers or assume both are needed.

## Schema reference

### `new.txt`
- Contains a database schema/policy export previously shared for 1Go.
- Use it as a reference, but remember it may be a snapshot and might not reflect the current live database.

## Current known verification status

| Item | Status |
|---|---|
| Social notifications migration | Created/delivered; execution and runtime behavior unverified |
| Private chat fixes migration | Existing file; live execution unverified |
| Messages preferences migration | Existing file; live execution unverified |
| Live database schema | Not directly queried in this workflow |

## Future migration entries

For every new SQL script, append:
1. Date and filename.
2. Screen/feature requiring it.
3. Tables, columns, indexes, policies, functions, and triggers touched.
4. Whether it reuses or overlaps an existing migration.
5. Whether it was run in Supabase (yes/no/not confirmed).
6. Test performed and outcome.

## Screen dependency note — `profile.tsx` (2026-10-26)
- **Features using SQL-backed notifications:** Post likes insert into `public.post_reactions`; new comments and replies insert into `public.comments`; comment likes insert into `public.comment_reactions` when that table exists; follow actions use `public.user_follows`.
- **Notification implementation:** Reuses `1Go_Social_Notifications_Migration_Fixed.sql` triggers to avoid duplicate client-side notification inserts.
- **Run status:** The migration has been prepared and previously had a failed partial run reported; it is **not confirmed successful** in Supabase. Re-run the full fixed migration if necessary, then test a post like, comment, reply, comment like (if supported), and follow. Do not run only the trigger-attachment tail.
- **No new SQL created for this screen edit.**


### `1Go_Room_Participant_Management_Migration.sql` (2026-10-28)
- **Purpose:** Let the room creator remove an active or muted participant from the room-participants screen.
- **Objects:** Creates/replaces `public.remove_room_participant(p_room_id uuid, p_user_id uuid)`, a `SECURITY DEFINER` function that verifies the signed-in user is the room's `creator_id`, prevents self-removal through this action, and changes the target membership status to the existing `removed` enum value. It grants execution to `authenticated` and revokes it from `PUBLIC` and `anon`; it does not add broad direct UPDATE/DELETE policies on `room_members`.
- **Dependency:** Assumes the existing `public.room_members.status` column uses `public.room_member_status` with `active`, `muted`, and `removed` values, and `public.rooms.creator_id` identifies the creator (as in the saved `new.txt` schema snapshot).
- **Overlap:** No overlap with the notification or private-chat migrations listed above.
- **Status:** Prepared for the Room Participants screen on 2026-10-28. **Not yet run or verified in the live Supabase project.** Run the whole file in the Supabase SQL Editor before expecting creator-removal actions to succeed.

### `1Go_Room_Participant_Remove_Ban_Migration.sql` (2026-10-28)
- **Purpose:** Separate room moderation into **Remove** (the user may rejoin) and **Remove and ban** (the user cannot rejoin).
- **Objects:** Creates `public.room_member_bans` with RLS enabled and no direct client table grants; replaces `public.remove_room_participant(uuid, uuid)`; adds `public.ban_room_participant(uuid, uuid, text)`; installs the `public.guard_room_member_join()` `BEFORE INSERT` trigger on `public.room_members`.
- **Behavior:** Both moderation functions verify that the caller is the room creator and cannot target themself. Remove sets the existing membership row to `removed` and clears any ban record. Remove and ban sets membership to `removed` and records the ban. The join trigger rejects banned users and reactivates existing `removed` rows for users who are not banned, preventing a duplicate-key error with the app's current direct insert join flow.
- **Safety / scope:** Does not drop tables or existing room data, and does not replace existing RLS policies. It assumes the schema snapshot’s `public.rooms.creator_id`, `public.room_members.status`, and `public.room_member_status` enum including `active`, `muted`, and `removed`.
- **Supersedes:** Treat the earlier `1Go_Room_Participant_Management_Migration.sql` as a remove-only draft; use this newer migration instead. If the earlier draft was already run, this script replaces its remove function and adds ban/rejoin handling.
- **Status:** Prepared and syntax-reviewed on 2026-10-28. **Not confirmed run or tested in the live Supabase database.** Run the complete migration in SQL Editor before relying on Remove / Remove and ban.

### Room screen dependency note (2026-10-28)
- `RoomParticipants_Remove_Ban_Updated.tsx` calls `remove_room_participant` or `ban_room_participant` according to the owner’s choice. Its profile press target continues to navigate to `/(app)/profile/[id]`.
- `1Go_Room_Chat_Membership_Compatibility_Updated.tsx` now treats only active/muted (or legacy null-status) rows as current members and counts only those rows. This is required so a removed user sees the join option instead of being treated as still in the room. The SQL join trigger handles normal rejoin and blocks banned users.
- **Verification status:** Both TSX files passed TypeScript transpile/syntax checks. Full app build, live RPC execution, and live Supabase behavior remain unverified.


### `1Go_Room_Leave_Room_Function_Fix.sql` (2026-10-28)
- **Purpose:** Make leaving a room reliable from both Room Chat and Room Info while retaining a membership history row so the existing join guard can reactivate a regular leaver.
- **Objects:** Creates/replaces `public.leave_room(p_room_id uuid)`, a `SECURITY DEFINER` function that validates authentication, confirms the room exists, prevents the creator from leaving their own room, and changes only the caller's active/muted/legacy-null membership to the existing `removed` status. Grants execution to `authenticated`, revokes it from `PUBLIC` and `anon`.
- **Safety / scope:** Does not delete room rows or messages, does not update another user's membership, and does not modify existing RLS policies. A banned user remains banned because the existing `room_member_bans` and `guard_room_member_join()` logic is untouched.
- **Dependency:** Assumes `public.room_members.status` uses `public.room_member_status` with `active`, `muted`, and `removed`; it is intended to coexist with `1Go_Room_Participant_Remove_Ban_Migration.sql`.
- **Status:** Prepared on 2026-10-28. **Not yet confirmed run or verified in the live Supabase database.** Run the complete file in the Supabase SQL Editor before testing Leave Room from either screen.

### Room Chat / Room Info updates (2026-10-28)
- `1Go_Room_Chat_Leave_Hide_Message_Reply_UI_Updated.tsx` uses `public.leave_room(uuid)` for leaving; it offers **Delete for me** by saving the message ID in the current user's local device storage (`AsyncStorage`). It does not update or delete `public.room_messages` for this action. Reply previews are restyled to avoid a full rounded box around the quoted message.
- `RoomInfoScreen_Leave_Room_Limit_Updated.tsx` uses the same leave RPC, filters out `removed` rows from member status/count, adds editable `max_participants` to the room-detail sheet, and removes the duplicate Edit control from About this room while retaining Manage Room → Edit room details.
- **Verification status:** TSX syntax/transpile checks are run for these files; full Expo build, package availability, live SQL execution, image uploads, and runtime behavior are not verified in this environment.

### `1Go_Room_Membership_And_Notifications_Complete_Migration.sql` (2026-10-28)
- **Purpose:** Consolidated, rerunnable migration for the existing social activity notifications, room participant remove/ban/leave/rejoin safeguards, and targeted room-chat notifications.
- **Objects:** Reuses/replaces the known social notification helper and social triggers from `1Go_Social_Notifications_Migration_Fixed.sql`; includes the `room_member_bans` table, `remove_room_participant`, `ban_room_participant`, `guard_room_member_join`, and `leave_room` functions/triggers from `1Go_Room_Membership_Management_Complete_Migration.sql`; adds `public._1go_notify_room_message_activity()` and `trg_1go_notify_room_message_activity` on `public.room_messages`.
- **Notification policy:** Creates in-app notifications for an active room member who is explicitly @mentioned or whose message receives a direct reply. The sender is excluded. If a recipient is both the reply target and mentioned in the same message, only the reply notification is created. It deliberately does not generate a notification for every room message to avoid flooding notification feeds. The room-chat page already persists reply/mention metadata in `message_body`; no client-side notification insert is added, avoiding duplicate notices.
- **Safety/overlap:** The script uses one transaction, does not drop tables or delete messages/memberships, and recreates only the known triggers it manages. It merges the previously prepared social-notification and room membership migrations, so use this consolidated file instead of separately running those older scripts for the same setup. It assumes the existing schema snapshot with `public.notifications`, `public.room_messages(room_id, sender_id, message_body)`, `public.room_members`, `public.rooms`, and the existing `public.room_member_status` values.
- **Status:** Prepared on 2026-10-28. **Not run or verified against the live Supabase database.** After running, test a room reply and an @mention from a second account and verify the recipient receives exactly one notification and tapping the notification follows the room destination supported by the app's notification screen.

### `1Go_Room_Chat_Governance_Complete_Migration.sql` (2026-10-28)
- **Purpose:** Add room-chat governance and engagement controls after `1Go_Room_Membership_And_Notifications_Complete_Migration.sql`.
- **Room settings:** Adds a durable `room_origin` marker (`general` or `individual`), join approval, admin-only messaging, link/voice/video/poll/event toggles, per-minute message limits, and configurable duplicate-spam thresholds/windows. General Rooms reject links and video calls server-side. Existing rows default to Individual Room until the app administrator explicitly classifies app-owned General Rooms.
- **Role compatibility:** The deployed schema snapshot contains `public.room_member_role` with `owner`, `moderator`, and `member`. The migration preserves that enum and maps the user-facing room-admin role to `moderator` where that enum exists; text-role schemas use `admin`.
- **Moderation:** Adds admin message deletion metadata, visible deletion placeholder behavior, pin metadata, reports and review queue, join request approval, audit history, repeat-message warnings/removal, role management, and admin-only/rate-limit/link guards. Removal and bans are audited; admins may manage ordinary members but must demote another admin before removing/banning them.
- **Collaboration:** Adds persisted reactions, message delivered/read receipts, per-user room notification mute/preferences, room polls/votes, room events, and RSVPs. Event reminder intervals are stored but require a separate scheduler/push-notification integration for actual scheduled delivery.
- **Safety:** Includes RLS policies, grants and server-side RPC/trigger checks. The migration contains no `DROP TABLE` statements and does not delete existing room or message rows.
- **Status:** Prepared and statically reviewed on 2026-10-28. **Not run against the live Supabase database and not integration-tested.** Test on a staging database first. The Create Room screen source was not available in the reviewed files; `RoomCreationSettingsFields.tsx` is prepared but still needs to be mounted into the existing room-creation form. The current call flow only handles call requests, not real-time audio/video media transport. Scheduled event reminders also need notification-delivery integration.


## Screen integration note — Create Room governance settings (2026-10-28)
- **Screen:** `src/app/(app)/create-room.tsx`, with standalone copy at `/mnt/data/1Go_CreateRoomScreen_SettingsIntegrated.tsx`.
- **Behavior:** Adds pre-creation switches and rate/spam limit fields. The existing `create_room_with_owner` workflow remains intact; then the screen calls `set_room_origin` for General Rooms and `update_room_moderation_settings` for persisted settings.
- **Database dependency:** Requires `1Go_Room_Chat_Governance_Complete_Migration.sql` to be applied successfully.
- **Verification:** TSX syntax transpilation passed. No full Expo typecheck/build or live Supabase RPC test was performed.
