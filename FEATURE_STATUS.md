# Requested room-chat feature status

| # | Feature | Status in this package |
|---:|---|---|
| 1 | Admin deletes another member's message with a visible notice | UI + SQL RPC/metadata |
| 2 | Promote/demote room admins | Participant screen + SQL RPC/audit |
| 3 | Admin-only messaging mode | Room settings + server-side message guard |
| 4 | Duplicate-message spam warnings and room-only auto-removal | Configurable settings + server-side trigger + warning feedback |
| 5 | Open joining or admin approval | Join settings, request/review RPCs, moderation queue |
| 6 | Pin/unpin messages | Chat menu, pinned badge, SQL RPC/audit |
| 7 | Report messages or members | Chat/participants UI, report storage and moderation queue |
| 8 | Admin action history | Audit table, logging routines and moderation screen |
| 9 | Configurable message rate limit | Room settings + server-side trigger |
| 10 | General/Individual Room link policy | `room_origin` classification + server-side link detection |
| 11 | Voice/video-call room permissions | Settings and server-side call-request gate; live media transport still required |
| 12 | Link/call settings in room settings | Room Info screen |
| 13 | Pre-creation settings | Integrated Create Room form + settings RPCs; General Room remains app-admin-only |
| 14 | Persisted reactions | Database table, policies, realtime and chat UI |
| 15 | Delivery/read indicators | Receipt table, policies and chat UI |
| 16 | Mute room notifications | Per-user preference UI and database notification filtering; OS push delivery is separate |
| 17 | Polls and voting | Poll screen, tables and RPCs |
| 18 | Events, RSVP/voting and reminders | Event screen, tables, RSVP and reminder interval storage; actual scheduled notification delivery still required |
