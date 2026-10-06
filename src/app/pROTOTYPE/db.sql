table_schema,table_name,table_type
auth,audit_log_entries,BASE TABLE
auth,custom_oauth_providers,BASE TABLE
auth,flow_state,BASE TABLE
auth,identities,BASE TABLE
auth,instances,BASE TABLE
auth,mfa_amr_claims,BASE TABLE
auth,mfa_challenges,BASE TABLE
auth,mfa_factors,BASE TABLE
auth,mfa_recovery_code_sets,BASE TABLE
auth,mfa_recovery_codes,BASE TABLE
auth,oauth_authorizations,BASE TABLE
auth,oauth_client_states,BASE TABLE
auth,oauth_clients,BASE TABLE
auth,oauth_consents,BASE TABLE
auth,one_time_tokens,BASE TABLE
auth,refresh_tokens,BASE TABLE
auth,saml_providers,BASE TABLE
auth,saml_relay_states,BASE TABLE
auth,schema_migrations,BASE TABLE
auth,scim_tokens,BASE TABLE
auth,scim_users,BASE TABLE
auth,sessions,BASE TABLE
auth,sso_domains,BASE TABLE
auth,sso_providers,BASE TABLE
auth,users,BASE TABLE
auth,webauthn_challenges,BASE TABLE
auth,webauthn_credentials,BASE TABLE
extensions,pg_stat_statements,VIEW
extensions,pg_stat_statements_info,VIEW
public,comments,BASE TABLE
public,conversation_goals,BASE TABLE
public,interest_categories,BASE TABLE
public,interests,BASE TABLE
public,levels,BASE TABLE
public,moderation_actions,BASE TABLE
public,notifications,BASE TABLE
public,organization_interests,BASE TABLE
public,organization_members,BASE TABLE
public,organizations,BASE TABLE
public,post_media,BASE TABLE
public,post_reactions,BASE TABLE
public,post_shares,BASE TABLE
public,posts,BASE TABLE
public,private_chat_members,BASE TABLE
public,private_chats,BASE TABLE
public,private_messages,BASE TABLE
public,profiles,BASE TABLE
public,reports,BASE TABLE
public,room_activity,BASE TABLE
public,room_call_requests,BASE TABLE
public,room_categories,BASE TABLE
public,room_follows,BASE TABLE
public,room_interests,BASE TABLE
public,room_members,BASE TABLE
public,room_messages,BASE TABLE
public,rooms,BASE TABLE
public,system_settings,BASE TABLE
public,user_blocks,BASE TABLE
public,user_conversation_goals,BASE TABLE
public,user_follows,BASE TABLE
public,user_interests,BASE TABLE
public,user_levels,BASE TABLE
public,user_restrictions,BASE TABLE
public,xp_transactions,BASE TABLE
realtime,messages,BASE TABLE
realtime,messages_2026_09_30,BASE TABLE
realtime,messages_2026_10_01,BASE TABLE
realtime,messages_2026_10_02,BASE TABLE
realtime,messages_2026_10_03,BASE TABLE
realtime,messages_2026_10_04,BASE TABLE
realtime,messages_2026_10_05,BASE TABLE
realtime,messages_2026_10_06,BASE TABLE
realtime,schema_migrations,BASE TABLE
realtime,subscription,BASE TABLE
storage,buckets,BASE TABLE
storage,buckets_analytics,BASE TABLE
storage,buckets_vectors,BASE TABLE
storage,migrations,BASE TABLE
storage,objects,BASE TABLE
storage,s3_multipart_uploads,BASE TABLE
storage,s3_multipart_uploads_parts,BASE TABLE
storage,vector_indexes,BASE TABLE
vault,decrypted_secrets,VIEW
vault,secrets,BASE TABLE

table_schema,table_name,ordinal_position,column_name,data_type,udt_schema,udt_name,is_nullable,column_default,character_maximum_length,numeric_precision,numeric_scale,datetime_precision
auth,audit_log_entries,1,instance_id,uuid,pg_catalog,uuid,YES,null,null,null,null,null
auth,audit_log_entries,2,id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,audit_log_entries,3,payload,json,pg_catalog,json,YES,null,null,null,null,null
auth,audit_log_entries,4,created_at,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,audit_log_entries,5,ip_address,character varying,pg_catalog,varchar,NO,''::character varying,64,null,null,null
auth,custom_oauth_providers,1,id,uuid,pg_catalog,uuid,NO,gen_random_uuid(),null,null,null,null
auth,custom_oauth_providers,2,provider_type,text,pg_catalog,text,NO,null,null,null,null,null
auth,custom_oauth_providers,3,identifier,text,pg_catalog,text,NO,null,null,null,null,null
auth,custom_oauth_providers,4,name,text,pg_catalog,text,NO,null,null,null,null,null
auth,custom_oauth_providers,5,client_id,text,pg_catalog,text,NO,null,null,null,null,null
auth,custom_oauth_providers,6,client_secret,text,pg_catalog,text,NO,null,null,null,null,null
auth,custom_oauth_providers,7,acceptable_client_ids,ARRAY,pg_catalog,_text,NO,'{}'::text[],null,null,null,null
auth,custom_oauth_providers,8,scopes,ARRAY,pg_catalog,_text,NO,'{}'::text[],null,null,null,null
auth,custom_oauth_providers,9,pkce_enabled,boolean,pg_catalog,bool,NO,true,null,null,null,null
auth,custom_oauth_providers,10,attribute_mapping,jsonb,pg_catalog,jsonb,NO,'{}'::jsonb,null,null,null,null
auth,custom_oauth_providers,11,authorization_params,jsonb,pg_catalog,jsonb,NO,'{}'::jsonb,null,null,null,null
auth,custom_oauth_providers,12,enabled,boolean,pg_catalog,bool,NO,true,null,null,null,null
auth,custom_oauth_providers,13,email_optional,boolean,pg_catalog,bool,NO,false,null,null,null,null
auth,custom_oauth_providers,14,issuer,text,pg_catalog,text,YES,null,null,null,null,null
auth,custom_oauth_providers,15,discovery_url,text,pg_catalog,text,YES,null,null,null,null,null
auth,custom_oauth_providers,16,skip_nonce_check,boolean,pg_catalog,bool,NO,false,null,null,null,null
auth,custom_oauth_providers,17,cached_discovery,jsonb,pg_catalog,jsonb,YES,null,null,null,null,null
auth,custom_oauth_providers,18,discovery_cached_at,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,custom_oauth_providers,19,authorization_url,text,pg_catalog,text,YES,null,null,null,null,null
auth,custom_oauth_providers,20,token_url,text,pg_catalog,text,YES,null,null,null,null,null
auth,custom_oauth_providers,21,userinfo_url,text,pg_catalog,text,YES,null,null,null,null,null
auth,custom_oauth_providers,22,jwks_uri,text,pg_catalog,text,YES,null,null,null,null,null
auth,custom_oauth_providers,23,created_at,timestamp with time zone,pg_catalog,timestamptz,NO,now(),null,null,null,6
auth,custom_oauth_providers,24,updated_at,timestamp with time zone,pg_catalog,timestamptz,NO,now(),null,null,null,6
auth,custom_oauth_providers,25,custom_claims_allowlist,ARRAY,pg_catalog,_text,NO,'{}'::text[],null,null,null,null
auth,flow_state,1,id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,flow_state,2,user_id,uuid,pg_catalog,uuid,YES,null,null,null,null,null
auth,flow_state,3,auth_code,text,pg_catalog,text,YES,null,null,null,null,null
auth,flow_state,4,code_challenge_method,USER-DEFINED,auth,code_challenge_method,YES,null,null,null,null,null
auth,flow_state,5,code_challenge,text,pg_catalog,text,YES,null,null,null,null,null
auth,flow_state,6,provider_type,text,pg_catalog,text,NO,null,null,null,null,null
auth,flow_state,7,provider_access_token,text,pg_catalog,text,YES,null,null,null,null,null
auth,flow_state,8,provider_refresh_token,text,pg_catalog,text,YES,null,null,null,null,null
auth,flow_state,9,created_at,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,flow_state,10,updated_at,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,flow_state,11,authentication_method,text,pg_catalog,text,NO,null,null,null,null,null
auth,flow_state,12,auth_code_issued_at,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,flow_state,13,invite_token,text,pg_catalog,text,YES,null,null,null,null,null
auth,flow_state,14,referrer,text,pg_catalog,text,YES,null,null,null,null,null
auth,flow_state,15,oauth_client_state_id,uuid,pg_catalog,uuid,YES,null,null,null,null,null
auth,flow_state,16,linking_target_id,uuid,pg_catalog,uuid,YES,null,null,null,null,null
auth,flow_state,17,email_optional,boolean,pg_catalog,bool,NO,false,null,null,null,null
auth,identities,1,provider_id,text,pg_catalog,text,NO,null,null,null,null,null
auth,identities,2,user_id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,identities,3,identity_data,jsonb,pg_catalog,jsonb,NO,null,null,null,null,null
auth,identities,4,provider,text,pg_catalog,text,NO,null,null,null,null,null
auth,identities,5,last_sign_in_at,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,identities,6,created_at,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,identities,7,updated_at,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,identities,8,email,text,pg_catalog,text,YES,null,null,null,null,null
auth,identities,9,id,uuid,pg_catalog,uuid,NO,gen_random_uuid(),null,null,null,null
auth,instances,1,id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,instances,2,uuid,uuid,pg_catalog,uuid,YES,null,null,null,null,null
auth,instances,3,raw_base_config,text,pg_catalog,text,YES,null,null,null,null,null
auth,instances,4,created_at,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,instances,5,updated_at,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,mfa_amr_claims,1,session_id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,mfa_amr_claims,2,created_at,timestamp with time zone,pg_catalog,timestamptz,NO,null,null,null,null,6
auth,mfa_amr_claims,3,updated_at,timestamp with time zone,pg_catalog,timestamptz,NO,null,null,null,null,6
auth,mfa_amr_claims,4,authentication_method,text,pg_catalog,text,NO,null,null,null,null,null
auth,mfa_amr_claims,5,id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,mfa_challenges,1,id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,mfa_challenges,2,factor_id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,mfa_challenges,3,created_at,timestamp with time zone,pg_catalog,timestamptz,NO,null,null,null,null,6
auth,mfa_challenges,4,verified_at,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,mfa_challenges,5,ip_address,inet,pg_catalog,inet,NO,null,null,null,null,null
auth,mfa_challenges,6,otp_code,text,pg_catalog,text,YES,null,null,null,null,null
auth,mfa_challenges,7,web_authn_session_data,jsonb,pg_catalog,jsonb,YES,null,null,null,null,null
auth,mfa_factors,1,id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,mfa_factors,2,user_id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,mfa_factors,3,friendly_name,text,pg_catalog,text,YES,null,null,null,null,null
auth,mfa_factors,4,factor_type,USER-DEFINED,auth,factor_type,NO,null,null,null,null,null
auth,mfa_factors,5,status,USER-DEFINED,auth,factor_status,NO,null,null,null,null,null
auth,mfa_factors,6,created_at,timestamp with time zone,pg_catalog,timestamptz,NO,null,null,null,null,6
auth,mfa_factors,7,updated_at,timestamp with time zone,pg_catalog,timestamptz,NO,null,null,null,null,6
auth,mfa_factors,8,secret,text,pg_catalog,text,YES,null,null,null,null,null
auth,mfa_factors,9,phone,text,pg_catalog,text,YES,null,null,null,null,null
auth,mfa_factors,10,last_challenged_at,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,mfa_factors,11,web_authn_credential,jsonb,pg_catalog,jsonb,YES,null,null,null,null,null
auth,mfa_factors,12,web_authn_aaguid,uuid,pg_catalog,uuid,YES,null,null,null,null,null
auth,mfa_factors,13,last_webauthn_challenge_data,jsonb,pg_catalog,jsonb,YES,null,null,null,null,null
auth,mfa_recovery_code_sets,1,id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,mfa_recovery_code_sets,2,user_id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,mfa_recovery_code_sets,3,mfa_factor_id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,mfa_recovery_code_sets,4,failed_verification_count,integer,pg_catalog,int4,NO,0,null,32,0,null
auth,mfa_recovery_code_sets,5,verification_locked_until,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,mfa_recovery_code_sets,6,created_at,timestamp with time zone,pg_catalog,timestamptz,NO,now(),null,null,null,6
auth,mfa_recovery_code_sets,7,updated_at,timestamp with time zone,pg_catalog,timestamptz,NO,now(),null,null,null,6
auth,mfa_recovery_codes,1,id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,mfa_recovery_codes,2,mfa_recovery_code_set_id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,mfa_recovery_codes,3,code_hash,text,pg_catalog,text,NO,null,null,null,null,null
auth,mfa_recovery_codes,4,consumed_at,timestamp with time zone,pg_catalog,timestamptz,YES,null,null,null,null,6
auth,mfa_recovery_codes,5,created_at,timestamp with time zone,pg_catalog,timestamptz,NO,now(),null,null,null,6
auth,oauth_authorizations,1,id,uuid,pg_catalog,uuid,NO,null,null,null,null,null
auth,oauth_authorizations,2,authorization_id,text,pg_catalog,text,NO,null,null,null,null,null

table_schema,table_name,constraint_name,column_name,ordinal_position
auth,audit_log_entries,audit_log_entries_pkey,id,1
auth,custom_oauth_providers,custom_oauth_providers_pkey,id,1
auth,flow_state,flow_state_pkey,id,1
auth,identities,identities_pkey,id,1
auth,instances,instances_pkey,id,1
auth,mfa_amr_claims,amr_id_pk,id,1
auth,mfa_challenges,mfa_challenges_pkey,id,1
auth,mfa_factors,mfa_factors_pkey,id,1
auth,mfa_recovery_code_sets,mfa_recovery_code_sets_pkey,id,1
auth,mfa_recovery_codes,mfa_recovery_codes_pkey,id,1
auth,oauth_authorizations,oauth_authorizations_pkey,id,1
auth,oauth_client_states,oauth_client_states_pkey,id,1
auth,oauth_clients,oauth_clients_pkey,id,1
auth,oauth_consents,oauth_consents_pkey,id,1
auth,one_time_tokens,one_time_tokens_pkey,id,1
auth,refresh_tokens,refresh_tokens_pkey,id,1
auth,saml_providers,saml_providers_pkey,id,1
auth,saml_relay_states,saml_relay_states_pkey,id,1
auth,scim_tokens,scim_tokens_pkey,id,1
auth,scim_users,scim_users_pkey,id,1
auth,sessions,sessions_pkey,id,1
auth,sso_domains,sso_domains_pkey,id,1
auth,sso_providers,sso_providers_pkey,id,1
auth,users,users_pkey,id,1
auth,webauthn_challenges,webauthn_challenges_pkey,id,1
auth,webauthn_credentials,webauthn_credentials_pkey,id,1
public,comments,comments_pkey,id,1
public,conversation_goals,conversation_goals_pkey,id,1
public,interest_categories,interest_categories_pkey,id,1
public,interests,interests_pkey,id,1
public,levels,levels_pkey,id,1
public,moderation_actions,moderation_actions_pkey,id,1
public,notifications,notifications_pkey,id,1
public,organization_interests,organization_interests_pkey,organization_id,1
public,organization_interests,organization_interests_pkey,interest_id,2
public,organization_members,organization_members_pkey,organization_id,1
public,organization_members,organization_members_pkey,user_id,2
public,organizations,organizations_pkey,id,1
public,post_media,post_media_pkey,id,1
public,post_reactions,post_reactions_pkey,post_id,1
public,post_reactions,post_reactions_pkey,user_id,2
public,post_shares,post_shares_pkey,id,1
public,posts,posts_pkey,id,1
public,private_chat_members,private_chat_members_pkey,chat_id,1
public,private_chat_members,private_chat_members_pkey,user_id,2
public,private_chats,private_chats_pkey,id,1
public,private_messages,private_messages_pkey,id,1
public,profiles,profiles_pkey,id,1
public,reports,reports_pkey,id,1
public,room_activity,room_activity_pkey,id,1
public,room_call_requests,room_call_requests_pkey,id,1
public,room_categories,room_categories_pkey,id,1
public,room_follows,room_follows_pkey,user_id,1
public,room_follows,room_follows_pkey,room_id,2
public,room_interests,room_interests_pkey,room_id,1
public,room_interests,room_interests_pkey,interest_id,2
public,room_members,room_members_pkey,id,1
public,room_messages,room_messages_pkey,id,1
public,rooms,rooms_pkey,id,1
public,system_settings,system_settings_pkey,key,1
public,user_blocks,user_blocks_pkey,id,1
public,user_conversation_goals,user_conversation_goals_pkey,user_id,1
public,user_conversation_goals,user_conversation_goals_pkey,goal_id,2
public,user_follows,user_follows_pkey,id,1
public,user_interests,user_interests_pkey,user_id,1
public,user_interests,user_interests_pkey,interest_id,2
public,user_levels,user_levels_pkey,user_id,1
public,user_restrictions,user_restrictions_pkey,id,1
public,xp_transactions,xp_transactions_pkey,id,1
realtime,messages,messages_pkey,id,1
realtime,messages,messages_pkey,inserted_at,2
realtime,messages_2026_09_30,messages_2026_09_30_pkey,id,1
realtime,messages_2026_09_30,messages_2026_09_30_pkey,inserted_at,2
realtime,messages_2026_10_01,messages_2026_10_01_pkey,id,1
realtime,messages_2026_10_01,messages_2026_10_01_pkey,inserted_at,2
realtime,messages_2026_10_02,messages_2026_10_02_pkey,id,1
realtime,messages_2026_10_02,messages_2026_10_02_pkey,inserted_at,2
realtime,messages_2026_10_03,messages_2026_10_03_pkey,id,1
realtime,messages_2026_10_03,messages_2026_10_03_pkey,inserted_at,2
realtime,messages_2026_10_04,messages_2026_10_04_pkey,id,1
realtime,messages_2026_10_04,messages_2026_10_04_pkey,inserted_at,2
realtime,messages_2026_10_05,messages_2026_10_05_pkey,id,1
realtime,messages_2026_10_05,messages_2026_10_05_pkey,inserted_at,2
realtime,messages_2026_10_06,messages_2026_10_06_pkey,id,1
realtime,messages_2026_10_06,messages_2026_10_06_pkey,inserted_at,2
realtime,schema_migrations,schema_migrations_pkey,version,1
realtime,subscription,pk_subscription,id,1
storage,buckets,buckets_pkey,id,1
storage,buckets_analytics,buckets_analytics_pkey,id,1
storage,objects,objects_pkey,id,1
storage,s3_multipart_uploads,s3_multipart_uploads_pkey,id,1
storage,s3_multipart_uploads_parts,s3_multipart_uploads_parts_pkey,id,1
vault,secrets,secrets_pkey,id,1

table_schema,table_name,constraint_name,column_name,referenced_schema,referenced_table,referenced_column,update_rule,delete_rule
public,comments,comments_author_id_fkey,author_id,public,profiles,id,NO ACTION,CASCADE
public,comments,comments_parent_comment_id_fkey,parent_comment_id,public,comments,id,NO ACTION,CASCADE
public,comments,comments_post_id_fkey,post_id,public,posts,id,NO ACTION,CASCADE
public,interests,interests_category_id_fkey,category_id,public,interest_categories,id,NO ACTION,SET NULL
public,moderation_actions,moderation_actions_actor_user_id_fkey,actor_user_id,public,profiles,id,NO ACTION,SET NULL
public,moderation_actions,moderation_actions_target_message_id_fkey,target_message_id,public,room_messages,id,NO ACTION,SET NULL
public,moderation_actions,moderation_actions_target_room_id_fkey,target_room_id,public,rooms,id,NO ACTION,SET NULL
public,moderation_actions,moderation_actions_target_user_id_fkey,target_user_id,public,profiles,id,NO ACTION,SET NULL
public,notifications,notifications_user_id_fkey,user_id,public,profiles,id,NO ACTION,CASCADE
public,organization_interests,organization_interests_interest_id_fkey,interest_id,public,interests,id,NO ACTION,CASCADE
public,organization_interests,organization_interests_organization_id_fkey,organization_id,public,organizations,id,NO ACTION,CASCADE
public,organization_members,organization_members_organization_id_fkey,organization_id,public,organizations,id,NO ACTION,CASCADE
public,organization_members,organization_members_user_id_fkey,user_id,public,profiles,id,NO ACTION,CASCADE
public,organizations,organizations_owner_id_fkey,owner_id,public,profiles,id,NO ACTION,NO ACTION
public,post_media,post_media_post_id_fkey,post_id,public,posts,id,NO ACTION,CASCADE
public,post_reactions,post_reactions_post_id_fkey,post_id,public,posts,id,NO ACTION,CASCADE
public,post_reactions,post_reactions_user_id_fkey,user_id,public,profiles,id,NO ACTION,CASCADE
public,post_shares,post_shares_post_id_fkey,post_id,public,posts,id,NO ACTION,CASCADE
public,post_shares,post_shares_user_id_fkey,user_id,public,profiles,id,NO ACTION,CASCADE
public,posts,posts_author_organization_id_fkey,author_organization_id,public,organizations,id,NO ACTION,CASCADE
public,posts,posts_author_user_id_fkey,author_user_id,public,profiles,id,NO ACTION,CASCADE
public,posts,posts_room_id_fkey,room_id,public,rooms,id,NO ACTION,SET NULL
public,posts,posts_topic_id_fkey,topic_id,public,interests,id,NO ACTION,SET NULL
public,private_chat_members,private_chat_members_chat_id_fkey,chat_id,public,private_chats,id,NO ACTION,CASCADE
public,private_chat_members,private_chat_members_user_id_fkey,user_id,public,profiles,id,NO ACTION,CASCADE
public,private_chats,private_chats_created_by_fkey,created_by,public,profiles,id,NO ACTION,SET NULL
public,private_messages,private_messages_chat_id_fkey,chat_id,public,private_chats,id,NO ACTION,CASCADE
public,private_messages,private_messages_sender_id_fkey,sender_id,public,profiles,id,NO ACTION,RESTRICT
public,reports,reports_message_id_fkey,message_id,public,room_messages,id,NO ACTION,SET NULL
public,reports,reports_reported_user_id_fkey,reported_user_id,public,profiles,id,NO ACTION,SET NULL
public,reports,reports_reporter_id_fkey,reporter_id,public,profiles,id,NO ACTION,CASCADE
public,reports,reports_room_id_fkey,room_id,public,rooms,id,NO ACTION,SET NULL
public,room_activity,room_activity_room_id_fkey,room_id,public,rooms,id,NO ACTION,CASCADE
public,room_activity,room_activity_user_id_fkey,user_id,public,profiles,id,NO ACTION,SET NULL
public,room_call_requests,room_call_requests_requester_id_fkey,requester_id,public,profiles,id,NO ACTION,CASCADE
public,room_call_requests,room_call_requests_responder_id_fkey,responder_id,public,profiles,id,NO ACTION,SET NULL
public,room_call_requests,room_call_requests_room_id_fkey,room_id,public,rooms,id,NO ACTION,CASCADE
public,room_follows,room_follows_room_id_fkey,room_id,public,rooms,id,NO ACTION,CASCADE
public,room_follows,room_follows_user_id_fkey,user_id,public,profiles,id,NO ACTION,CASCADE
public,room_interests,room_interests_interest_id_fkey,interest_id,public,interests,id,NO ACTION,CASCADE
public,room_interests,room_interests_room_id_fkey,room_id,public,rooms,id,NO ACTION,CASCADE
public,room_members,room_members_room_id_fkey,room_id,public,rooms,id,NO ACTION,CASCADE
public,room_members,room_members_user_id_fkey,user_id,public,profiles,id,NO ACTION,CASCADE
public,room_messages,room_messages_room_id_fkey,room_id,public,rooms,id,NO ACTION,CASCADE
public,room_messages,room_messages_sender_id_fkey,sender_id,public,profiles,id,NO ACTION,RESTRICT
public,rooms,rooms_category_id_fkey,category_id,public,room_categories,id,NO ACTION,SET NULL
public,rooms,rooms_creator_id_fkey,creator_id,public,profiles,id,NO ACTION,SET NULL
public,user_blocks,user_blocks_blocked_id_fkey,blocked_id,public,profiles,id,NO ACTION,CASCADE
public,user_blocks,user_blocks_blocker_id_fkey,blocker_id,public,profiles,id,NO ACTION,CASCADE
public,user_conversation_goals,user_conversation_goals_goal_id_fkey,goal_id,public,conversation_goals,id,NO ACTION,CASCADE
public,user_conversation_goals,user_conversation_goals_user_id_fkey,user_id,public,profiles,id,NO ACTION,CASCADE
public,user_follows,user_follows_followed_user_id_fkey,followed_user_id,public,profiles,id,NO ACTION,CASCADE
public,user_follows,user_follows_follower_id_fkey,follower_id,public,profiles,id,NO ACTION,CASCADE
public,user_follows,user_follows_organization_fk,followed_organization_id,public,organizations,id,NO ACTION,CASCADE
public,user_interests,user_interests_interest_id_fkey,interest_id,public,interests,id,NO ACTION,CASCADE
public,user_interests,user_interests_user_id_fkey,user_id,public,profiles,id,NO ACTION,CASCADE
public,user_levels,user_levels_level_id_fkey,level_id,public,levels,id,NO ACTION,NO ACTION
public,user_levels,user_levels_user_id_fkey,user_id,public,profiles,id,NO ACTION,CASCADE
public,user_restrictions,user_restrictions_room_id_fkey,room_id,public,rooms,id,NO ACTION,CASCADE
public,user_restrictions,user_restrictions_user_id_fkey,user_id,public,profiles,id,NO ACTION,CASCADE
public,xp_transactions,xp_transactions_user_id_fkey,user_id,public,profiles,id,NO ACTION,CASCADE

table_schema,table_name,constraint_name,constraint_type,check_clause
auth,audit_log_entries,16498_16529_2_not_null,CHECK,null
auth,audit_log_entries,16498_16529_5_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_10_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_11_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_12_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_13_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_16_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_1_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_23_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_24_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_25_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_2_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_3_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_4_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_5_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_6_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_7_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_8_not_null,CHECK,null
auth,custom_oauth_providers,16498_17084_9_not_null,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_authorization_url_https,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_authorization_url_length,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_client_id_length,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_discovery_url_length,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_identifier_format,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_issuer_length,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_jwks_uri_https,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_jwks_uri_length,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_name_length,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_oauth2_requires_endpoints,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_oidc_discovery_url_https,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_oidc_issuer_https,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_oidc_requires_issuer,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_provider_type_check,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_token_url_https,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_token_url_length,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_userinfo_url_https,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_userinfo_url_length,CHECK,null
auth,custom_oauth_providers,custom_oauth_providers_identifier_key,UNIQUE,null
auth,flow_state,16498_16889_11_not_null,CHECK,null
auth,flow_state,16498_16889_17_not_null,CHECK,null
auth,flow_state,16498_16889_1_not_null,CHECK,null
auth,flow_state,16498_16889_6_not_null,CHECK,null
auth,identities,16498_16686_1_not_null,CHECK,null
auth,identities,16498_16686_2_not_null,CHECK,null
auth,identities,16498_16686_3_not_null,CHECK,null
auth,identities,16498_16686_4_not_null,CHECK,null
auth,identities,16498_16686_9_not_null,CHECK,null
auth,identities,identities_provider_id_provider_unique,UNIQUE,null
auth,instances,16498_16522_1_not_null,CHECK,null
auth,mfa_amr_claims,16498_16776_1_not_null,CHECK,null
auth,mfa_amr_claims,16498_16776_2_not_null,CHECK,null
auth,mfa_amr_claims,16498_16776_3_not_null,CHECK,null
auth,mfa_amr_claims,16498_16776_4_not_null,CHECK,null
auth,mfa_amr_claims,16498_16776_5_not_null,CHECK,null
auth,mfa_amr_claims,mfa_amr_claims_session_id_authentication_method_pkey,UNIQUE,null
auth,mfa_challenges,16498_16764_1_not_null,CHECK,null
auth,mfa_challenges,16498_16764_2_not_null,CHECK,null
auth,mfa_challenges,16498_16764_3_not_null,CHECK,null
auth,mfa_challenges,16498_16764_5_not_null,CHECK,null
auth,mfa_factors,16498_16751_1_not_null,CHECK,null
auth,mfa_factors,16498_16751_2_not_null,CHECK,null
auth,mfa_factors,16498_16751_4_not_null,CHECK,null
auth,mfa_factors,16498_16751_5_not_null,CHECK,null
auth,mfa_factors,16498_16751_6_not_null,CHECK,null
auth,mfa_factors,16498_16751_7_not_null,CHECK,null
auth,mfa_factors,mfa_factors_last_challenged_at_key,UNIQUE,null
auth,mfa_recovery_code_sets,16498_17219_1_not_null,CHECK,null
auth,mfa_recovery_code_sets,16498_17219_2_not_null,CHECK,null
auth,mfa_recovery_code_sets,16498_17219_3_not_null,CHECK,null
auth,mfa_recovery_code_sets,16498_17219_4_not_null,CHECK,null
auth,mfa_recovery_code_sets,16498_17219_6_not_null,CHECK,null
auth,mfa_recovery_code_sets,16498_17219_7_not_null,CHECK,null
auth,mfa_recovery_code_sets,mfa_recovery_code_sets_failed_verification_count_check,CHECK,null
auth,mfa_recovery_code_sets,mfa_recovery_code_sets_mfa_factor_id_key,UNIQUE,null
auth,mfa_recovery_code_sets,mfa_recovery_code_sets_user_id_key,UNIQUE,null
auth,mfa_recovery_codes,16498_17242_1_not_null,CHECK,null
auth,mfa_recovery_codes,16498_17242_2_not_null,CHECK,null
auth,mfa_recovery_codes,16498_17242_3_not_null,CHECK,null
auth,mfa_recovery_codes,16498_17242_5_not_null,CHECK,null
auth,oauth_authorizations,16498_17001_11_not_null,CHECK,null
auth,oauth_authorizations,16498_17001_12_not_null,CHECK,null
auth,oauth_authorizations,16498_17001_14_not_null,CHECK,null
auth,oauth_authorizations,16498_17001_15_not_null,CHECK,null
auth,oauth_authorizations,16498_17001_1_not_null,CHECK,null
auth,oauth_authorizations,16498_17001_2_not_null,CHECK,null
auth,oauth_authorizations,16498_17001_3_not_null,CHECK,null
auth,oauth_authorizations,16498_17001_5_not_null,CHECK,null
auth,oauth_authorizations,16498_17001_6_not_null,CHECK,null
auth,oauth_authorizations,oauth_authorizations_authorization_code_length,CHECK,null
auth,oauth_authorizations,oauth_authorizations_code_challenge_length,CHECK,null
auth,oauth_authorizations,oauth_authorizations_expires_at_future,CHECK,null
auth,oauth_authorizations,oauth_authorizations_nonce_length,CHECK,null
auth,oauth_authorizations,oauth_authorizations_redirect_uri_length,CHECK,null
auth,oauth_authorizations,oauth_authorizations_resource_length,CHECK,null
auth,oauth_authorizations,oauth_authorizations_scope_length,CHECK,null
auth,oauth_authorizations,oauth_authorizations_state_length,CHECK,null
auth,oauth_authorizations,oauth_authorizations_authorization_code_key,UNIQUE,null
auth,oauth_authorizations,oauth_authorizations_authorization_id_key,UNIQUE,null
auth,oauth_client_states,16498_17074_1_not_null,CHECK,null
auth,oauth_client_states,16498_17074_2_not_null,CHECK,null

schema_name,enum_name,enumsortorder,enum_value
auth,aal_level,1,aal1
auth,aal_level,2,aal2
auth,aal_level,3,aal3
auth,code_challenge_method,1,s256
auth,code_challenge_method,2,plain
auth,factor_status,1,unverified
auth,factor_status,2,verified
auth,factor_type,1,totp
auth,factor_type,2,webauthn
auth,factor_type,3,phone
auth,factor_type,4,recovery_code
auth,oauth_authorization_status,1,pending
auth,oauth_authorization_status,2,approved
auth,oauth_authorization_status,3,denied
auth,oauth_authorization_status,4,expired
auth,oauth_client_type,1,public
auth,oauth_client_type,2,confidential
auth,oauth_registration_type,1,dynamic
auth,oauth_registration_type,2,manual
auth,oauth_response_type,1,code
auth,one_time_token_type,1,confirmation_token
auth,one_time_token_type,2,reauthentication_token
auth,one_time_token_type,3,recovery_token
auth,one_time_token_type,4,email_change_token_new
auth,one_time_token_type,5,email_change_token_current
auth,one_time_token_type,6,phone_change_token
public,conversation_type,1,direct
public,conversation_type,2,group
public,message_type,1,text
public,message_type,2,image
public,message_type,3,audio
public,message_type,4,video
public,moderation_status,1,pending
public,moderation_status,2,approved
public,moderation_status,3,flagged
public,moderation_status,4,deleted
public,moderation_status,5,rejected
public,organization_status,1,active
public,organization_status,2,disabled
public,report_status,1,open
public,report_status,2,reviewing
public,report_status,3,resolved
public,report_status,4,dismissed
public,restriction_scope,1,account
public,restriction_scope,2,room
public,restriction_type,1,messaging
public,restriction_type,2,joining
public,restriction_type,3,account
public,room_member_role,1,owner
public,room_member_role,2,moderator
public,room_member_role,3,member
public,room_member_status,1,active
public,room_member_status,2,muted
public,room_member_status,3,removed
public,room_member_status,4,left
public,room_member_status,5,banned
public,room_status,1,active
public,room_status,2,locked
public,room_status,3,expired
public,room_status,4,ended
public,room_status,5,disabled
public,room_type,1,temporary
public,room_type,2,permanent
public,room_visibility,1,public
public,room_visibility,2,private
public,user_role,1,user
public,user_role,2,admin
public,user_status,1,active
public,user_status,2,suspended
public,user_status,3,banned
public,user_status,4,deleted
realtime,action,1,INSERT
realtime,action,2,UPDATE
realtime,action,3,DELETE
realtime,action,4,TRUNCATE
realtime,action,5,ERROR
realtime,equality_op,1,eq
realtime,equality_op,2,neq
realtime,equality_op,3,lt
realtime,equality_op,4,lte
realtime,equality_op,5,gt
realtime,equality_op,6,gte
realtime,equality_op,7,in
realtime,equality_op,8,like
realtime,equality_op,9,ilike
realtime,equality_op,10,is
realtime,equality_op,11,match
realtime,equality_op,12,imatch
realtime,equality_op,13,isdistinct
storage,buckettype,1,STANDARD
storage,buckettype,2,ANALYTICS
storage,buckettype,3,VECTOR

schema_name,table_name,index_name,index_definition
auth,audit_log_entries,audit_log_entries_pkey,CREATE UNIQUE INDEX audit_log_entries_pkey ON auth.audit_log_entries USING btree (id)
auth,audit_log_entries,audit_logs_instance_id_idx,CREATE INDEX audit_logs_instance_id_idx ON auth.audit_log_entries USING btree (instance_id)
auth,custom_oauth_providers,custom_oauth_providers_created_at_idx,CREATE INDEX custom_oauth_providers_created_at_idx ON auth.custom_oauth_providers USING btree (created_at)
auth,custom_oauth_providers,custom_oauth_providers_enabled_idx,CREATE INDEX custom_oauth_providers_enabled_idx ON auth.custom_oauth_providers USING btree (enabled)
auth,custom_oauth_providers,custom_oauth_providers_identifier_idx,CREATE INDEX custom_oauth_providers_identifier_idx ON auth.custom_oauth_providers USING btree (identifier)
auth,custom_oauth_providers,custom_oauth_providers_identifier_key,CREATE UNIQUE INDEX custom_oauth_providers_identifier_key ON auth.custom_oauth_providers USING btree (identifier)
auth,custom_oauth_providers,custom_oauth_providers_pkey,CREATE UNIQUE INDEX custom_oauth_providers_pkey ON auth.custom_oauth_providers USING btree (id)
auth,custom_oauth_providers,custom_oauth_providers_provider_type_idx,CREATE INDEX custom_oauth_providers_provider_type_idx ON auth.custom_oauth_providers USING btree (provider_type)
auth,flow_state,flow_state_created_at_idx,CREATE INDEX flow_state_created_at_idx ON auth.flow_state USING btree (created_at DESC)
auth,flow_state,flow_state_pkey,CREATE UNIQUE INDEX flow_state_pkey ON auth.flow_state USING btree (id)
auth,flow_state,idx_auth_code,CREATE INDEX idx_auth_code ON auth.flow_state USING btree (auth_code)
auth,flow_state,idx_user_id_auth_method,"CREATE INDEX idx_user_id_auth_method ON auth.flow_state USING btree (user_id, authentication_method)"
auth,identities,identities_email_idx,CREATE INDEX identities_email_idx ON auth.identities USING btree (email text_pattern_ops)
auth,identities,identities_pkey,CREATE UNIQUE INDEX identities_pkey ON auth.identities USING btree (id)
auth,identities,identities_provider_id_provider_unique,"CREATE UNIQUE INDEX identities_provider_id_provider_unique ON auth.identities USING btree (provider_id, provider)"
auth,identities,identities_user_id_idx,CREATE INDEX identities_user_id_idx ON auth.identities USING btree (user_id)
auth,instances,instances_pkey,CREATE UNIQUE INDEX instances_pkey ON auth.instances USING btree (id)
auth,mfa_amr_claims,amr_id_pk,CREATE UNIQUE INDEX amr_id_pk ON auth.mfa_amr_claims USING btree (id)
auth,mfa_amr_claims,mfa_amr_claims_session_id_authentication_method_pkey,"CREATE UNIQUE INDEX mfa_amr_claims_session_id_authentication_method_pkey ON auth.mfa_amr_claims USING btree (session_id, authentication_method)"
auth,mfa_challenges,mfa_challenge_created_at_idx,CREATE INDEX mfa_challenge_created_at_idx ON auth.mfa_challenges USING btree (created_at DESC)
auth,mfa_challenges,mfa_challenges_pkey,CREATE UNIQUE INDEX mfa_challenges_pkey ON auth.mfa_challenges USING btree (id)
auth,mfa_factors,factor_id_created_at_idx,"CREATE INDEX factor_id_created_at_idx ON auth.mfa_factors USING btree (user_id, created_at)"
auth,mfa_factors,mfa_factors_last_challenged_at_key,CREATE UNIQUE INDEX mfa_factors_last_challenged_at_key ON auth.mfa_factors USING btree (last_challenged_at)
auth,mfa_factors,mfa_factors_pkey,CREATE UNIQUE INDEX mfa_factors_pkey ON auth.mfa_factors USING btree (id)
auth,mfa_factors,mfa_factors_user_friendly_name_unique,"CREATE UNIQUE INDEX mfa_factors_user_friendly_name_unique ON auth.mfa_factors USING btree (friendly_name, user_id) WHERE (TRIM(BOTH FROM friendly_name) <> ''::text)"
auth,mfa_factors,mfa_factors_user_id_idx,CREATE INDEX mfa_factors_user_id_idx ON auth.mfa_factors USING btree (user_id)
auth,mfa_factors,unique_phone_factor_per_user,"CREATE UNIQUE INDEX unique_phone_factor_per_user ON auth.mfa_factors USING btree (user_id, phone)"
auth,mfa_recovery_code_sets,mfa_recovery_code_sets_mfa_factor_id_key,CREATE UNIQUE INDEX mfa_recovery_code_sets_mfa_factor_id_key ON auth.mfa_recovery_code_sets USING btree (mfa_factor_id)
auth,mfa_recovery_code_sets,mfa_recovery_code_sets_pkey,CREATE UNIQUE INDEX mfa_recovery_code_sets_pkey ON auth.mfa_recovery_code_sets USING btree (id)
auth,mfa_recovery_code_sets,mfa_recovery_code_sets_user_id_key,CREATE UNIQUE INDEX mfa_recovery_code_sets_user_id_key ON auth.mfa_recovery_code_sets USING btree (user_id)
auth,mfa_recovery_codes,mfa_recovery_codes_pkey,CREATE UNIQUE INDEX mfa_recovery_codes_pkey ON auth.mfa_recovery_codes USING btree (id)
auth,mfa_recovery_codes,mfa_recovery_codes_set_id_idx,CREATE INDEX mfa_recovery_codes_set_id_idx ON auth.mfa_recovery_codes USING btree (mfa_recovery_code_set_id)
auth,oauth_authorizations,oauth_auth_pending_exp_idx,CREATE INDEX oauth_auth_pending_exp_idx ON auth.oauth_authorizations USING btree (expires_at) WHERE (status = 'pending'::auth.oauth_authorization_status)
auth,oauth_authorizations,oauth_authorizations_authorization_code_key,CREATE UNIQUE INDEX oauth_authorizations_authorization_code_key ON auth.oauth_authorizations USING btree (authorization_code)
auth,oauth_authorizations,oauth_authorizations_authorization_id_key,CREATE UNIQUE INDEX oauth_authorizations_authorization_id_key ON auth.oauth_authorizations USING btree (authorization_id)
auth,oauth_authorizations,oauth_authorizations_pkey,CREATE UNIQUE INDEX oauth_authorizations_pkey ON auth.oauth_authorizations USING btree (id)
auth,oauth_client_states,idx_oauth_client_states_created_at,CREATE INDEX idx_oauth_client_states_created_at ON auth.oauth_client_states USING btree (created_at)
auth,oauth_client_states,oauth_client_states_pkey,CREATE UNIQUE INDEX oauth_client_states_pkey ON auth.oauth_client_states USING btree (id)
auth,oauth_clients,oauth_clients_deleted_at_idx,CREATE INDEX oauth_clients_deleted_at_idx ON auth.oauth_clients USING btree (deleted_at)
auth,oauth_clients,oauth_clients_pkey,CREATE UNIQUE INDEX oauth_clients_pkey ON auth.oauth_clients USING btree (id)
auth,oauth_consents,oauth_consents_active_client_idx,CREATE INDEX oauth_consents_active_client_idx ON auth.oauth_consents USING btree (client_id) WHERE (revoked_at IS NULL)
auth,oauth_consents,oauth_consents_active_user_client_idx,"CREATE INDEX oauth_consents_active_user_client_idx ON auth.oauth_consents USING btree (user_id, client_id) WHERE (revoked_at IS NULL)"
auth,oauth_consents,oauth_consents_pkey,CREATE UNIQUE INDEX oauth_consents_pkey ON auth.oauth_consents USING btree (id)
auth,oauth_consents,oauth_consents_user_client_unique,"CREATE UNIQUE INDEX oauth_consents_user_client_unique ON auth.oauth_consents USING btree (user_id, client_id)"
auth,oauth_consents,oauth_consents_user_order_idx,"CREATE INDEX oauth_consents_user_order_idx ON auth.oauth_consents USING btree (user_id, granted_at DESC)"
auth,one_time_tokens,one_time_tokens_pkey,CREATE UNIQUE INDEX one_time_tokens_pkey ON auth.one_time_tokens USING btree (id)
auth,one_time_tokens,one_time_tokens_relates_to_hash_idx,CREATE INDEX one_time_tokens_relates_to_hash_idx ON auth.one_time_tokens USING hash (relates_to)
auth,one_time_tokens,one_time_tokens_token_hash_hash_idx,CREATE INDEX one_time_tokens_token_hash_hash_idx ON auth.one_time_tokens USING hash (token_hash)
auth,one_time_tokens,one_time_tokens_user_id_token_type_key,"CREATE UNIQUE INDEX one_time_tokens_user_id_token_type_key ON auth.one_time_tokens USING btree (user_id, token_type)"
auth,refresh_tokens,refresh_tokens_instance_id_idx,CREATE INDEX refresh_tokens_instance_id_idx ON auth.refresh_tokens USING btree (instance_id)
auth,refresh_tokens,refresh_tokens_instance_id_user_id_idx,"CREATE INDEX refresh_tokens_instance_id_user_id_idx ON auth.refresh_tokens USING btree (instance_id, user_id)"
auth,refresh_tokens,refresh_tokens_parent_idx,CREATE INDEX refresh_tokens_parent_idx ON auth.refresh_tokens USING btree (parent)
auth,refresh_tokens,refresh_tokens_pkey,CREATE UNIQUE INDEX refresh_tokens_pkey ON auth.refresh_tokens USING btree (id)
auth,refresh_tokens,refresh_tokens_session_id_revoked_idx,"CREATE INDEX refresh_tokens_session_id_revoked_idx ON auth.refresh_tokens USING btree (session_id, revoked)"
auth,refresh_tokens,refresh_tokens_token_unique,CREATE UNIQUE INDEX refresh_tokens_token_unique ON auth.refresh_tokens USING btree (token)
auth,refresh_tokens,refresh_tokens_updated_at_idx,CREATE INDEX refresh_tokens_updated_at_idx ON auth.refresh_tokens USING btree (updated_at DESC)
auth,saml_providers,saml_providers_entity_id_key,CREATE UNIQUE INDEX saml_providers_entity_id_key ON auth.saml_providers USING btree (entity_id)
auth,saml_providers,saml_providers_pkey,CREATE UNIQUE INDEX saml_providers_pkey ON auth.saml_providers USING btree (id)
auth,saml_providers,saml_providers_sso_provider_id_idx,CREATE INDEX saml_providers_sso_provider_id_idx ON auth.saml_providers USING btree (sso_provider_id)
auth,saml_relay_states,saml_relay_states_created_at_idx,CREATE INDEX saml_relay_states_created_at_idx ON auth.saml_relay_states USING btree (created_at DESC)
auth,saml_relay_states,saml_relay_states_for_email_idx,CREATE INDEX saml_relay_states_for_email_idx ON auth.saml_relay_states USING btree (for_email)
auth,saml_relay_states,saml_relay_states_pkey,CREATE UNIQUE INDEX saml_relay_states_pkey ON auth.saml_relay_states USING btree (id)
auth,saml_relay_states,saml_relay_states_sso_provider_id_idx,CREATE INDEX saml_relay_states_sso_provider_id_idx ON auth.saml_relay_states USING btree (sso_provider_id)
auth,schema_migrations,schema_migrations_pkey,CREATE UNIQUE INDEX schema_migrations_pkey ON auth.schema_migrations USING btree (version)
auth,scim_tokens,scim_tokens_expires_at_idx,CREATE INDEX scim_tokens_expires_at_idx ON auth.scim_tokens USING btree (expires_at)
auth,scim_tokens,scim_tokens_pkey,CREATE UNIQUE INDEX scim_tokens_pkey ON auth.scim_tokens USING btree (id)
auth,scim_tokens,scim_tokens_revoked_at_idx,CREATE INDEX scim_tokens_revoked_at_idx ON auth.scim_tokens USING btree (revoked_at)
auth,scim_tokens,scim_tokens_sso_provider_id_idx,CREATE INDEX scim_tokens_sso_provider_id_idx ON auth.scim_tokens USING btree (sso_provider_id)
auth,scim_tokens,scim_tokens_token_hash_key,CREATE UNIQUE INDEX scim_tokens_token_hash_key ON auth.scim_tokens USING btree (token_hash)
auth,scim_users,scim_users_created_at_idx,"CREATE INDEX scim_users_created_at_idx ON auth.scim_users USING btree (sso_provider_id, created_at, id) WHERE (deleted_at IS NULL)"
auth,scim_users,scim_users_deleted_at_idx,CREATE INDEX scim_users_deleted_at_idx ON auth.scim_users USING btree (deleted_at)
auth,scim_users,scim_users_external_id_key,"CREATE UNIQUE INDEX scim_users_external_id_key ON auth.scim_users USING btree (sso_provider_id, external_id) WHERE ((external_id IS NOT NULL) AND (deleted_at IS NULL))"
auth,scim_users,scim_users_id_idx,"CREATE INDEX scim_users_id_idx ON auth.scim_users USING btree (sso_provider_id, id) WHERE (deleted_at IS NULL)"
auth,scim_users,scim_users_pkey,CREATE UNIQUE INDEX scim_users_pkey ON auth.scim_users USING btree (id)
auth,scim_users,scim_users_sso_provider_id_idx,CREATE INDEX scim_users_sso_provider_id_idx ON auth.scim_users USING btree (sso_provider_id)
auth,scim_users,scim_users_updated_at_idx,"CREATE INDEX scim_users_updated_at_idx ON auth.scim_users USING btree (sso_provider_id, updated_at, id) WHERE (deleted_at IS NULL)"
auth,scim_users,scim_users_user_id_idx,CREATE INDEX scim_users_user_id_idx ON auth.scim_users USING btree (user_id)
auth,scim_users,scim_users_user_name_idx,"CREATE INDEX scim_users_user_name_idx ON auth.scim_users USING btree (sso_provider_id, user_name COLLATE ""C"", id) WHERE (deleted_at IS NULL)"
auth,scim_users,scim_users_user_name_key,"CREATE UNIQUE INDEX scim_users_user_name_key ON auth.scim_users USING btree (sso_provider_id, user_name) WHERE (deleted_at IS NULL)"
auth,sessions,sessions_not_after_idx,CREATE INDEX sessions_not_after_idx ON auth.sessions USING btree (not_after DESC)
auth,sessions,sessions_oauth_client_id_idx,CREATE INDEX sessions_oauth_client_id_idx ON auth.sessions USING btree (oauth_client_id)
auth,sessions,sessions_pkey,CREATE UNIQUE INDEX sessions_pkey ON auth.sessions USING btree (id)
auth,sessions,sessions_user_id_idx,CREATE INDEX sessions_user_id_idx ON auth.sessions USING btree (user_id)
auth,sessions,user_id_created_at_idx,"CREATE INDEX user_id_created_at_idx ON auth.sessions USING btree (user_id, created_at)"
auth,sso_domains,sso_domains_domain_idx,CREATE UNIQUE INDEX sso_domains_domain_idx ON auth.sso_domains USING btree (lower(domain))
auth,sso_domains,sso_domains_pkey,CREATE UNIQUE INDEX sso_domains_pkey ON auth.sso_domains USING btree (id)
auth,sso_domains,sso_domains_sso_provider_id_idx,CREATE INDEX sso_domains_sso_provider_id_idx ON auth.sso_domains USING btree (sso_provider_id)
auth,sso_providers,sso_providers_pkey,CREATE UNIQUE INDEX sso_providers_pkey ON auth.sso_providers USING btree (id)
auth,sso_providers,sso_providers_resource_id_idx,CREATE UNIQUE INDEX sso_providers_resource_id_idx ON auth.sso_providers USING btree (lower(resource_id))
auth,sso_providers,sso_providers_resource_id_pattern_idx,CREATE INDEX sso_providers_resource_id_pattern_idx ON auth.sso_providers USING btree (resource_id text_pattern_ops)
auth,users,confirmation_token_idx,CREATE UNIQUE INDEX confirmation_token_idx ON auth.users USING btree (confirmation_token) WHERE ((confirmation_token)::text !~ '^[0-9 ]*$'::text)
auth,users,email_change_token_current_idx,CREATE UNIQUE INDEX email_change_token_current_idx ON auth.users USING btree (email_change_token_current) WHERE ((email_change_token_current)::text !~ '^[0-9 ]*$'::text)
auth,users,email_change_token_new_idx,CREATE UNIQUE INDEX email_change_token_new_idx ON auth.users USING btree (email_change_token_new) WHERE ((email_change_token_new)::text !~ '^[0-9 ]*$'::text)
auth,users,idx_users_created_at_desc,CREATE INDEX idx_users_created_at_desc ON auth.users USING btree (created_at DESC)
auth,users,idx_users_email,CREATE INDEX idx_users_email ON auth.users USING btree (email)
auth,users,idx_users_last_sign_in_at_desc,CREATE INDEX idx_users_last_sign_in_at_desc ON auth.users USING btree (last_sign_in_at DESC)
auth,users,idx_users_name,CREATE INDEX idx_users_name ON auth.users USING btree (((raw_user_meta_data ->> 'name'::text))) WHERE ((raw_user_meta_data ->> 'name'::text) IS NOT NULL)
auth,users,reauthentication_token_idx,CREATE UNIQUE INDEX reauthentication_token_idx ON auth.users USING btree (reauthentication_token) WHERE ((reauthentication_token)::text !~ '^[0-9 ]*$'::text)
auth,users,recovery_token_idx,CREATE UNIQUE INDEX recovery_token_idx ON auth.users USING btree (recovery_token) WHERE ((recovery_token)::text !~ '^[0-9 ]*$'::text)
auth,users,users_email_partial_key,CREATE UNIQUE INDEX users_email_partial_key ON auth.users USING btree (email) WHERE (is_sso_user = false)

schema_name,table_name,rls_enabled,rls_forced
auth,audit_log_entries,true,false
auth,custom_oauth_providers,false,false
auth,flow_state,true,false
auth,identities,true,false
auth,instances,true,false
auth,mfa_amr_claims,true,false
auth,mfa_challenges,true,false
auth,mfa_factors,true,false
auth,mfa_recovery_code_sets,false,false
auth,mfa_recovery_codes,false,false
auth,oauth_authorizations,false,false
auth,oauth_client_states,false,false
auth,oauth_clients,false,false
auth,oauth_consents,false,false
auth,one_time_tokens,true,false
auth,refresh_tokens,true,false
auth,saml_providers,true,false
auth,saml_relay_states,true,false
auth,schema_migrations,true,false
auth,scim_tokens,false,false
auth,scim_users,false,false
auth,sessions,true,false
auth,sso_domains,true,false
auth,sso_providers,true,false
auth,users,true,false
auth,webauthn_challenges,false,false
auth,webauthn_credentials,false,false
public,comments,true,false
public,conversation_goals,true,false
public,interest_categories,true,false
public,interests,true,false
public,levels,true,false
public,moderation_actions,true,false
public,notifications,true,false
public,organization_interests,true,false
public,organization_members,true,false
public,organizations,true,false
public,post_media,true,false
public,post_reactions,true,false
public,post_shares,true,false
public,posts,true,false
public,private_chat_members,true,false
public,private_chats,true,false
public,private_messages,true,false
public,profiles,true,false
public,reports,true,false
public,room_activity,true,false
public,room_call_requests,true,false
public,room_categories,true,false
public,room_follows,true,false
public,room_interests,true,false
public,room_members,true,false
public,room_messages,true,false
public,rooms,true,false
public,system_settings,true,false
public,user_blocks,true,false
public,user_conversation_goals,true,false
public,user_follows,true,false
public,user_interests,true,false
public,user_levels,true,false
public,user_restrictions,true,false
public,xp_transactions,true,false
realtime,messages,true,false
realtime,messages_2026_09_30,false,false
realtime,messages_2026_10_01,false,false
realtime,messages_2026_10_02,false,false
realtime,messages_2026_10_03,false,false
realtime,messages_2026_10_04,false,false
realtime,messages_2026_10_05,false,false
realtime,messages_2026_10_06,false,false
realtime,schema_migrations,false,false
realtime,subscription,false,false
storage,buckets,true,false
storage,buckets_analytics,true,false
storage,buckets_vectors,true,false
storage,migrations,true,false
storage,objects,true,false
storage,s3_multipart_uploads,true,false
storage,s3_multipart_uploads_parts,true,false
storage,vector_indexes,true,false
vault,secrets,false,false



schema_name,table_name,policy_name,permissive,roles,command,using_expression,with_check
public,comments,comments_own_insert,PERMISSIVE,{authenticated},INSERT,null,(author_id = auth.uid())
public,comments,comments_own_update,PERMISSIVE,{authenticated},UPDATE,(author_id = auth.uid()),(author_id = auth.uid())
public,comments,comments_public_read,PERMISSIVE,{authenticated},SELECT,true,null
public,conversation_goals,Authenticated users can read conversation goals,PERMISSIVE,{authenticated},SELECT,(status = 'active'::text),null
public,interest_categories,Authenticated users can read interest categories,PERMISSIVE,{authenticated},SELECT,(status = 'active'::text),null
public,interests,Authenticated users can read interests,PERMISSIVE,{authenticated},SELECT,(status = 'active'::text),null
public,moderation_actions,moderation_admin_read,PERMISSIVE,{authenticated},SELECT,is_admin(),null
public,notifications,notifications_own,PERMISSIVE,{authenticated},SELECT,(user_id = auth.uid()),null
public,notifications,notifications_own_update,PERMISSIVE,{authenticated},UPDATE,(user_id = auth.uid()),(user_id = auth.uid())
public,organization_interests,Admins can manage organization interests,PERMISSIVE,{authenticated},ALL,( SELECT is_admin() AS is_admin),( SELECT is_admin() AS is_admin)
public,organization_interests,Authenticated users can read organization interests,PERMISSIVE,{authenticated},SELECT,true,null
public,organization_members,organization_members_read,PERMISSIVE,{authenticated},SELECT,true,null
public,organizations,Authenticated users can discover organizations,PERMISSIVE,{authenticated},SELECT,(status = 'active'::organization_status),null
public,organizations,organizations_owner_insert,PERMISSIVE,{authenticated},INSERT,null,(owner_id = auth.uid())
public,organizations,organizations_owner_update,PERMISSIVE,{authenticated},UPDATE,(owner_id = auth.uid()),(owner_id = auth.uid())
public,organizations,organizations_public_read,PERMISSIVE,{authenticated},SELECT,(status = 'active'::organization_status),null
public,post_media,post_media_owner_delete,PERMISSIVE,{authenticated},DELETE,"(EXISTS ( SELECT 1
   FROM posts p
  WHERE ((p.id = post_media.post_id) AND ((p.author_user_id = auth.uid()) OR (EXISTS ( SELECT 1
           FROM organization_members om
          WHERE ((om.organization_id = p.author_organization_id) AND (om.user_id = auth.uid()))))))))",null
public,post_media,post_media_owner_insert,PERMISSIVE,{authenticated},INSERT,null,"(EXISTS ( SELECT 1
   FROM posts p
  WHERE ((p.id = post_media.post_id) AND ((p.author_user_id = auth.uid()) OR (EXISTS ( SELECT 1
           FROM organization_members om
          WHERE ((om.organization_id = p.author_organization_id) AND (om.user_id = auth.uid()))))))))"
public,post_media,post_media_read,PERMISSIVE,{authenticated},SELECT,"(EXISTS ( SELECT 1
   FROM posts p
  WHERE ((p.id = post_media.post_id) AND ((p.visibility = 'public'::room_visibility) OR (p.author_user_id = auth.uid()) OR (EXISTS ( SELECT 1
           FROM organization_members om
          WHERE ((om.organization_id = p.author_organization_id) AND (om.user_id = auth.uid()))))))))",null
public,post_reactions,reactions_own_write,PERMISSIVE,{authenticated},ALL,(user_id = auth.uid()),(user_id = auth.uid())
public,post_reactions,reactions_read,PERMISSIVE,{authenticated},SELECT,true,null
public,post_shares,post_shares_own_insert,PERMISSIVE,{authenticated},INSERT,null,(user_id = auth.uid())
public,post_shares,post_shares_read,PERMISSIVE,{authenticated},SELECT,true,null
public,posts,own_posts_insert,PERMISSIVE,{authenticated},INSERT,null,"((author_user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM organization_members om
  WHERE ((om.organization_id = posts.author_organization_id) AND (om.user_id = auth.uid())))))"
public,posts,own_posts_read,PERMISSIVE,{authenticated},SELECT,"((author_user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM organization_members om
  WHERE ((om.organization_id = posts.author_organization_id) AND (om.user_id = auth.uid())))))",null
public,posts,own_posts_update,PERMISSIVE,{authenticated},UPDATE,"((author_user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM organization_members om
  WHERE ((om.organization_id = posts.author_organization_id) AND (om.user_id = auth.uid())))))",null
public,posts,public_posts_read,PERMISSIVE,{authenticated},SELECT,(visibility = 'public'::room_visibility),null
public,private_chat_members,private_chat_members_read,PERMISSIVE,{authenticated},SELECT,(user_id = auth.uid()),null
public,private_chats,private_chats_read_member,PERMISSIVE,{authenticated},SELECT,"(EXISTS ( SELECT 1
   FROM private_chat_members pcm
  WHERE ((pcm.chat_id = private_chats.id) AND (pcm.user_id = auth.uid()))))",null
public,private_messages,private_messages_member_insert,PERMISSIVE,{authenticated},INSERT,null,"((sender_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM private_chat_members pcm
  WHERE ((pcm.chat_id = private_messages.chat_id) AND (pcm.user_id = auth.uid())))))"
public,private_messages,private_messages_member_read,PERMISSIVE,{authenticated},SELECT,"(EXISTS ( SELECT 1
   FROM private_chat_members pcm
  WHERE ((pcm.chat_id = private_messages.chat_id) AND (pcm.user_id = auth.uid()))))",null
public,profiles,profiles_public_read,PERMISSIVE,{authenticated},SELECT,(status <> 'deleted'::user_status),null
public,profiles,profiles_self_update,PERMISSIVE,{authenticated},UPDATE,(id = auth.uid()),(id = auth.uid())
public,reports,reports_create,PERMISSIVE,{authenticated},INSERT,null,(reporter_id = auth.uid())
public,reports,reports_own_read,PERMISSIVE,{authenticated},SELECT,((reporter_id = auth.uid()) OR is_admin()),null
public,room_call_requests,Members can create their own call requests,PERMISSIVE,{public},INSERT,null,"((requester_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM room_members rm
  WHERE ((rm.room_id = room_call_requests.room_id) AND (rm.user_id = auth.uid())))))"
public,room_call_requests,Room members can respond to call requests,PERMISSIVE,{public},UPDATE,"(EXISTS ( SELECT 1
   FROM room_members rm
  WHERE ((rm.room_id = room_call_requests.room_id) AND (rm.user_id = auth.uid()))))","(EXISTS ( SELECT 1
   FROM room_members rm
  WHERE ((rm.room_id = room_call_requests.room_id) AND (rm.user_id = auth.uid()))))"
public,room_call_requests,Room members can view call requests,PERMISSIVE,{public},SELECT,"(EXISTS ( SELECT 1
   FROM room_members rm
  WHERE ((rm.room_id = room_call_requests.room_id) AND (rm.user_id = auth.uid()))))",null
public,room_follows,room_follows_own,PERMISSIVE,{authenticated},ALL,(user_id = auth.uid()),(user_id = auth.uid())
public,room_interests,Admins can manage room interests,PERMISSIVE,{authenticated},ALL,( SELECT is_admin() AS is_admin),( SELECT is_admin() AS is_admin)
public,room_interests,Authenticated users can read room interests,PERMISSIVE,{authenticated},SELECT,true,null
public,room_members,join_public_room,PERMISSIVE,{authenticated},INSERT,null,"((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM rooms r
  WHERE ((r.id = room_members.room_id) AND (r.visibility = 'public'::room_visibility) AND (r.status = 'active'::room_status)))))"
public,room_members,leave_own_room,PERMISSIVE,{authenticated},UPDATE,(user_id = auth.uid()),null
public,room_members,room_members_read,PERMISSIVE,{authenticated},SELECT,"((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM rooms r
  WHERE ((r.id = room_members.room_id) AND (r.visibility = 'public'::room_visibility) AND (r.status = ANY (ARRAY['active'::room_status, 'locked'::room_status]))))))",null
public,room_messages,room_messages_insert,PERMISSIVE,{authenticated},INSERT,null,(sender_id = auth.uid())
public,room_messages,room_messages_own_update,PERMISSIVE,{authenticated},UPDATE,(sender_id = auth.uid()),(sender_id = auth.uid())
public,room_messages,room_messages_read,PERMISSIVE,{authenticated},SELECT,"(EXISTS ( SELECT 1
   FROM room_members rm
  WHERE ((rm.room_id = room_messages.room_id) AND (rm.user_id = auth.uid()) AND (rm.status = ANY (ARRAY['active'::room_member_status, 'muted'::room_member_status])))))",null
public,rooms,create_temporary_room,PERMISSIVE,{authenticated},INSERT,null,((creator_id = auth.uid()) AND (room_type = 'temporary'::room_type))
public,rooms,creator_update_room,PERMISSIVE,{authenticated},UPDATE,(creator_id = auth.uid()),(creator_id = auth.uid())
public,rooms,own_room_read,PERMISSIVE,{authenticated},SELECT,(creator_id = auth.uid()),null
public,rooms,public_rooms_read,PERMISSIVE,{authenticated},SELECT,"((visibility = 'public'::room_visibility) AND (status = ANY (ARRAY['active'::room_status, 'locked'::room_status])))",null
public,user_blocks,blocks_delete_own,PERMISSIVE,{authenticated},DELETE,(blocker_id = auth.uid()),null
public,user_blocks,blocks_insert_own,PERMISSIVE,{authenticated},INSERT,null,(blocker_id = auth.uid())
public,user_blocks,blocks_read_own,PERMISSIVE,{authenticated},SELECT,(blocker_id = auth.uid()),null
public,user_conversation_goals,Users can add their conversation goals,PERMISSIVE,{authenticated},INSERT,null,(user_id = ( SELECT auth.uid() AS uid))
public,user_conversation_goals,Users can delete their conversation goals,PERMISSIVE,{authenticated},DELETE,(user_id = ( SELECT auth.uid() AS uid)),null
public,user_conversation_goals,Users can read their conversation goals,PERMISSIVE,{authenticated},SELECT,(user_id = ( SELECT auth.uid() AS uid)),null
public,user_follows,Users can create their follows,PERMISSIVE,{authenticated},INSERT,null,(follower_id = ( SELECT auth.uid() AS uid))
public,user_follows,Users can remove their follows,PERMISSIVE,{authenticated},DELETE,(follower_id = ( SELECT auth.uid() AS uid)),null
public,user_follows,Users can view their follows,PERMISSIVE,{authenticated},SELECT,(follower_id = ( SELECT auth.uid() AS uid)),null
public,user_follows,follows_delete,PERMISSIVE,{authenticated},DELETE,(follower_id = auth.uid()),null
public,user_follows,follows_insert,PERMISSIVE,{authenticated},INSERT,null,(follower_id = auth.uid())
public,user_follows,follows_read,PERMISSIVE,{authenticated},SELECT,((follower_id = auth.uid()) OR (followed_user_id = auth.uid())),null
public,user_follows,user_follows_profile_public_read,PERMISSIVE,{authenticated},SELECT,true,null
public,user_interests,Users can delete their interests,PERMISSIVE,{authenticated},DELETE,(user_id = ( SELECT auth.uid() AS uid)),null
public,user_interests,Users can insert their interests,PERMISSIVE,{authenticated},INSERT,null,(user_id = ( SELECT auth.uid() AS uid))
public,user_interests,Users can read their interests,PERMISSIVE,{authenticated},SELECT,(user_id = ( SELECT auth.uid() AS uid)),null
public,user_interests,user_interests_self_delete,PERMISSIVE,{authenticated},DELETE,(user_id = auth.uid()),null
public,user_interests,user_interests_self_insert,PERMISSIVE,{authenticated},INSERT,null,(user_id = auth.uid())
public,user_interests,user_interests_self_read,PERMISSIVE,{authenticated},SELECT,(user_id = auth.uid()),null
public,user_levels,user_levels_read,PERMISSIVE,{authenticated},SELECT,(user_id = auth.uid()),null
public,user_restrictions,restrictions_own_read,PERMISSIVE,{authenticated},SELECT,((user_id = auth.uid()) OR is_admin()),null
public,xp_transactions,xp_transactions_read_own,PERMISSIVE,{authenticated},SELECT,(user_id = auth.uid()),null
storage,objects,Users can delete their own profile avatar,PERMISSIVE,{authenticated},DELETE,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),null
storage,objects,Users can read profile avatars,PERMISSIVE,{authenticated},SELECT,(bucket_id = 'profile-media'::text),null
storage,objects,Users can update their own profile avatar,PERMISSIVE,{authenticated},UPDATE,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text))
storage,objects,Users can upload their own profile avatar,PERMISSIVE,{authenticated},INSERT,null,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text))
storage,objects,onego_create_org_logo_delete,PERMISSIVE,{authenticated},DELETE,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'organizations'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),null
storage,objects,onego_create_org_logo_insert,PERMISSIVE,{authenticated},INSERT,null,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'organizations'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text))
storage,objects,onego_create_post_media_delete,PERMISSIVE,{authenticated},DELETE,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'posts'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),null
storage,objects,onego_create_post_media_insert,PERMISSIVE,{authenticated},INSERT,null,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'posts'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text))
storage,objects,onego_create_post_media_read,PERMISSIVE,{authenticated},SELECT,"((bucket_id = 'profile-media'::text) AND ((((storage.foldername(name))[1] = 'posts'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)) OR (EXISTS ( SELECT 1
   FROM (post_media pm
     JOIN posts p ON ((p.id = pm.post_id)))
  WHERE ((pm.media_url = objects.name) AND (p.visibility = 'public'::room_visibility))))))",null
storage,objects,onego_room_media_delete_v1,PERMISSIVE,{authenticated},DELETE,"((bucket_id = 'room-media'::text) AND (split_part(name, '/'::text, 2) = ( SELECT (auth.uid())::text AS uid)))",null
storage,objects,onego_room_media_insert_v1,PERMISSIVE,{authenticated},INSERT,null,"((bucket_id = 'room-media'::text) AND (split_part(name, '/'::text, 2) = ( SELECT (auth.uid())::text AS uid)) AND (EXISTS ( SELECT 1
   FROM room_members rm
  WHERE (((rm.room_id)::text = split_part(objects.name, '/'::text, 1)) AND (rm.user_id = ( SELECT auth.uid() AS uid))))))"
storage,objects,onego_room_media_select_v1,PERMISSIVE,{authenticated},SELECT,"((bucket_id = 'room-media'::text) AND (EXISTS ( SELECT 1
   FROM room_members rm
  WHERE (((rm.room_id)::text = split_part(objects.name, '/'::text, 1)) AND (rm.user_id = ( SELECT auth.uid() AS uid))))))",null
storage,objects,profile_media_cover_delete,PERMISSIVE,{authenticated},DELETE,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'covers'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),null
storage,objects,profile_media_cover_insert,PERMISSIVE,{authenticated},INSERT,null,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'covers'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text))
storage,objects,profile_media_cover_select,PERMISSIVE,{authenticated},SELECT,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'covers'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),null
storage,objects,profile_media_cover_update,PERMISSIVE,{authenticated},UPDATE,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'covers'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'covers'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text))

schema_name,function_name,arguments,return_type,security_definer,leakproof,language,function_definition
auth,email,,text,false,false,sql,"CREATE OR REPLACE FUNCTION auth.email()
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.email', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email')
  )::text
$function$
"
auth,jwt,,jsonb,false,false,sql,"CREATE OR REPLACE FUNCTION auth.jwt()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  select 
    coalesce(
        nullif(current_setting('request.jwt.claim', true), ''),
        nullif(current_setting('request.jwt.claims', true), '')
    )::jsonb
$function$
"
auth,role,,text,false,false,sql,"CREATE OR REPLACE FUNCTION auth.role()
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text
$function$
"
auth,uid,,uuid,false,false,sql,"CREATE OR REPLACE FUNCTION auth.uid()
 RETURNS uuid
 LANGUAGE sql
 STABLE
AS $function$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$function$
"
extensions,armor,"bytea, text[], text[]",text,false,false,c,"CREATE OR REPLACE FUNCTION extensions.armor(bytea, text[], text[])
 RETURNS text
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_armor$function$
"
extensions,armor,bytea,text,false,false,c,"CREATE OR REPLACE FUNCTION extensions.armor(bytea)
 RETURNS text
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_armor$function$
"
extensions,crypt,"text, text",text,false,false,c,"CREATE OR REPLACE FUNCTION extensions.crypt(text, text)
 RETURNS text
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_crypt$function$
"
extensions,dearmor,text,bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.dearmor(text)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_dearmor$function$
"
extensions,decrypt,"bytea, bytea, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.decrypt(bytea, bytea, text)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_decrypt$function$
"
extensions,decrypt_iv,"bytea, bytea, bytea, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.decrypt_iv(bytea, bytea, bytea, text)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_decrypt_iv$function$
"
extensions,digest,"bytea, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.digest(bytea, text)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_digest$function$
"
extensions,digest,"text, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.digest(text, text)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_digest$function$
"
extensions,encrypt,"bytea, bytea, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.encrypt(bytea, bytea, text)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_encrypt$function$
"
extensions,encrypt_iv,"bytea, bytea, bytea, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.encrypt_iv(bytea, bytea, bytea, text)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_encrypt_iv$function$
"
extensions,gen_random_bytes,integer,bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.gen_random_bytes(integer)
 RETURNS bytea
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_random_bytes$function$
"
extensions,gen_random_uuid,,uuid,false,false,c,"CREATE OR REPLACE FUNCTION extensions.gen_random_uuid()
 RETURNS uuid
 LANGUAGE c
 PARALLEL SAFE
AS '$libdir/pgcrypto', $function$pg_random_uuid$function$
"
extensions,gen_salt,"text, integer",text,false,false,c,"CREATE OR REPLACE FUNCTION extensions.gen_salt(text, integer)
 RETURNS text
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_gen_salt_rounds$function$
"
extensions,gen_salt,text,text,false,false,c,"CREATE OR REPLACE FUNCTION extensions.gen_salt(text)
 RETURNS text
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_gen_salt$function$
"
extensions,grant_pg_cron_access,,event_trigger,false,false,plpgsql,"CREATE OR REPLACE FUNCTION extensions.grant_pg_cron_access()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF EXISTS (
    SELECT
    FROM pg_event_trigger_ddl_commands() AS ev
    JOIN pg_extension AS ext
    ON ev.objid = ext.oid
    WHERE ext.extname = 'pg_cron'
  )
  THEN
    grant usage on schema cron to postgres with grant option;

    alter default privileges in schema cron grant all on tables to postgres with grant option;
    alter default privileges in schema cron grant all on functions to postgres with grant option;
    alter default privileges in schema cron grant all on sequences to postgres with grant option;

    alter default privileges for user supabase_admin in schema cron grant all
        on sequences to postgres with grant option;
    alter default privileges for user supabase_admin in schema cron grant all
        on tables to postgres with grant option;
    alter default privileges for user supabase_admin in schema cron grant all
        on functions to postgres with grant option;

    grant all privileges on all tables in schema cron to postgres with grant option;
    revoke all on table cron.job from postgres;
    grant select on table cron.job to postgres with grant option;
    revoke trigger on cron.job_run_details from postgres;
  END IF;
END;
$function$
"
extensions,grant_pg_graphql_access,,event_trigger,false,false,plpgsql,"CREATE OR REPLACE FUNCTION extensions.grant_pg_graphql_access()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
    if not exists (
        select 1
        from pg_catalog.pg_event_trigger_ddl_commands() ev
        join pg_catalog.pg_extension e on ev.objid = e.oid
        where e.extname = 'pg_graphql'
    ) then
        return;
    end if;

    drop function if exists graphql_public.graphql;
    create or replace function graphql_public.graphql(
        ""operationName"" text default null,
        query text default null,
        variables jsonb default null,
        extensions jsonb default null
    )
        returns jsonb
        language sql
    as $$
        select graphql.resolve(
            query := query,
            variables := coalesce(variables, '{}'),
            ""operationName"" := ""operationName"",
            extensions := extensions
        );
    $$;

    -- Attach the wrapper to the extension so DROP EXTENSION cascades to it,
    -- which in turn triggers set_graphql_placeholder to reinstall the ""not enabled"" stub.
    alter extension pg_graphql add function graphql_public.graphql(text, text, jsonb, jsonb);

    grant usage on schema graphql to postgres, anon, authenticated, service_role;
    grant execute on function graphql.resolve to postgres, anon, authenticated, service_role;
    grant usage on schema graphql to postgres with grant option;
    grant usage on schema graphql_public to postgres with grant option;
end;
$function$
"
extensions,grant_pg_net_access,,event_trigger,false,false,plpgsql,"CREATE OR REPLACE FUNCTION extensions.grant_pg_net_access()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_event_trigger_ddl_commands() AS ev
    JOIN pg_extension AS ext
    ON ev.objid = ext.oid
    WHERE ext.extname = 'pg_net'
  )
  THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_roles
      WHERE rolname = 'supabase_functions_admin'
    )
    THEN
      CREATE USER supabase_functions_admin NOINHERIT CREATEROLE LOGIN NOREPLICATION;
    END IF;

    GRANT USAGE ON SCHEMA net TO supabase_functions_admin, postgres, anon, authenticated, service_role;

    IF EXISTS (
      SELECT FROM pg_extension
      WHERE extname = 'pg_net'
      -- all versions in use on existing projects as of 2025-02-20
      -- version 0.12.0 onwards don't need these applied
      AND extversion IN ('0.2', '0.6', '0.7', '0.7.1', '0.8.0', '0.10.0', '0.11.0')
    ) THEN
      ALTER function net.http_get(url text, params jsonb, headers jsonb, timeout_milliseconds integer) SECURITY DEFINER;
      ALTER function net.http_post(url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds integer) SECURITY DEFINER;

      ALTER function net.http_get(url text, params jsonb, headers jsonb, timeout_milliseconds integer) SET search_path = net;
      ALTER function net.http_post(url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds integer) SET search_path = net;

      REVOKE ALL ON FUNCTION net.http_get(url text, params jsonb, headers jsonb, timeout_milliseconds integer) FROM PUBLIC;
      REVOKE ALL ON FUNCTION net.http_post(url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds integer) FROM PUBLIC;

      GRANT EXECUTE ON FUNCTION net.http_get(url text, params jsonb, headers jsonb, timeout_milliseconds integer) TO supabase_functions_admin, postgres, anon, authenticated, service_role;
      GRANT EXECUTE ON FUNCTION net.http_post(url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds integer) TO supabase_functions_admin, postgres, anon, authenticated, service_role;
    END IF;
  END IF;
END;
$function$
"
extensions,hmac,"bytea, bytea, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.hmac(bytea, bytea, text)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_hmac$function$
"
extensions,hmac,"text, text, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.hmac(text, text, text)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pg_hmac$function$
"
extensions,pg_stat_statements,"showtext boolean, OUT userid oid, OUT dbid oid, OUT toplevel boolean, OUT queryid bigint, OUT query text, OUT plans bigint, OUT total_plan_time double precision, OUT min_plan_time double precision, OUT max_plan_time double precision, OUT mean_plan_time double precision, OUT stddev_plan_time double precision, OUT calls bigint, OUT total_exec_time double precision, OUT min_exec_time double precision, OUT max_exec_time double precision, OUT mean_exec_time double precision, OUT stddev_exec_time double precision, OUT rows bigint, OUT shared_blks_hit bigint, OUT shared_blks_read bigint, OUT shared_blks_dirtied bigint, OUT shared_blks_written bigint, OUT local_blks_hit bigint, OUT local_blks_read bigint, OUT local_blks_dirtied bigint, OUT local_blks_written bigint, OUT temp_blks_read bigint, OUT temp_blks_written bigint, OUT shared_blk_read_time double precision, OUT shared_blk_write_time double precision, OUT local_blk_read_time double precision, OUT local_blk_write_time double precision, OUT temp_blk_read_time double precision, OUT temp_blk_write_time double precision, OUT wal_records bigint, OUT wal_fpi bigint, OUT wal_bytes numeric, OUT jit_functions bigint, OUT jit_generation_time double precision, OUT jit_inlining_count bigint, OUT jit_inlining_time double precision, OUT jit_optimization_count bigint, OUT jit_optimization_time double precision, OUT jit_emission_count bigint, OUT jit_emission_time double precision, OUT jit_deform_count bigint, OUT jit_deform_time double precision, OUT stats_since timestamp with time zone, OUT minmax_stats_since timestamp with time zone",SETOF record,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pg_stat_statements(showtext boolean, OUT userid oid, OUT dbid oid, OUT toplevel boolean, OUT queryid bigint, OUT query text, OUT plans bigint, OUT total_plan_time double precision, OUT min_plan_time double precision, OUT max_plan_time double precision, OUT mean_plan_time double precision, OUT stddev_plan_time double precision, OUT calls bigint, OUT total_exec_time double precision, OUT min_exec_time double precision, OUT max_exec_time double precision, OUT mean_exec_time double precision, OUT stddev_exec_time double precision, OUT rows bigint, OUT shared_blks_hit bigint, OUT shared_blks_read bigint, OUT shared_blks_dirtied bigint, OUT shared_blks_written bigint, OUT local_blks_hit bigint, OUT local_blks_read bigint, OUT local_blks_dirtied bigint, OUT local_blks_written bigint, OUT temp_blks_read bigint, OUT temp_blks_written bigint, OUT shared_blk_read_time double precision, OUT shared_blk_write_time double precision, OUT local_blk_read_time double precision, OUT local_blk_write_time double precision, OUT temp_blk_read_time double precision, OUT temp_blk_write_time double precision, OUT wal_records bigint, OUT wal_fpi bigint, OUT wal_bytes numeric, OUT jit_functions bigint, OUT jit_generation_time double precision, OUT jit_inlining_count bigint, OUT jit_inlining_time double precision, OUT jit_optimization_count bigint, OUT jit_optimization_time double precision, OUT jit_emission_count bigint, OUT jit_emission_time double precision, OUT jit_deform_count bigint, OUT jit_deform_time double precision, OUT stats_since timestamp with time zone, OUT minmax_stats_since timestamp with time zone)
 RETURNS SETOF record
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pg_stat_statements', $function$pg_stat_statements_1_11$function$
"
extensions,pg_stat_statements_info,"OUT dealloc bigint, OUT stats_reset timestamp with time zone",record,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pg_stat_statements_info(OUT dealloc bigint, OUT stats_reset timestamp with time zone)
 RETURNS record
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pg_stat_statements', $function$pg_stat_statements_info$function$
"
extensions,pg_stat_statements_reset,"userid oid, dbid oid, queryid bigint, minmax_only boolean",timestamp with time zone,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pg_stat_statements_reset(userid oid DEFAULT 0, dbid oid DEFAULT 0, queryid bigint DEFAULT 0, minmax_only boolean DEFAULT false)
 RETURNS timestamp with time zone
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pg_stat_statements', $function$pg_stat_statements_reset_1_11$function$
"
extensions,pgp_armor_headers,"text, OUT key text, OUT value text",SETOF record,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_armor_headers(text, OUT key text, OUT value text)
 RETURNS SETOF record
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_armor_headers$function$
"
extensions,pgp_key_id,bytea,text,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_key_id(bytea)
 RETURNS text
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_key_id_w$function$
"
extensions,pgp_pub_decrypt,"bytea, bytea",text,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_pub_decrypt(bytea, bytea)
 RETURNS text
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_pub_decrypt_text$function$
"
extensions,pgp_pub_decrypt,"bytea, bytea, text, text",text,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_pub_decrypt(bytea, bytea, text, text)
 RETURNS text
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_pub_decrypt_text$function$
"
extensions,pgp_pub_decrypt,"bytea, bytea, text",text,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_pub_decrypt(bytea, bytea, text)
 RETURNS text
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_pub_decrypt_text$function$
"
extensions,pgp_pub_decrypt_bytea,"bytea, bytea",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_pub_decrypt_bytea$function$
"
extensions,pgp_pub_decrypt_bytea,"bytea, bytea, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea, text)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_pub_decrypt_bytea$function$
"
extensions,pgp_pub_decrypt_bytea,"bytea, bytea, text, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea, text, text)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_pub_decrypt_bytea$function$
"
extensions,pgp_pub_encrypt,"text, bytea",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_pub_encrypt(text, bytea)
 RETURNS bytea
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_pub_encrypt_text$function$
"
extensions,pgp_pub_encrypt,"text, bytea, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_pub_encrypt(text, bytea, text)
 RETURNS bytea
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_pub_encrypt_text$function$
"
extensions,pgp_pub_encrypt_bytea,"bytea, bytea, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_pub_encrypt_bytea(bytea, bytea, text)
 RETURNS bytea
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_pub_encrypt_bytea$function$
"
extensions,pgp_pub_encrypt_bytea,"bytea, bytea",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_pub_encrypt_bytea(bytea, bytea)
 RETURNS bytea
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_pub_encrypt_bytea$function$
"
extensions,pgp_sym_decrypt,"bytea, text, text",text,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_sym_decrypt(bytea, text, text)
 RETURNS text
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_sym_decrypt_text$function$
"
extensions,pgp_sym_decrypt,"bytea, text",text,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_sym_decrypt(bytea, text)
 RETURNS text
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_sym_decrypt_text$function$
"
extensions,pgp_sym_decrypt_bytea,"bytea, text, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_sym_decrypt_bytea(bytea, text, text)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_sym_decrypt_bytea$function$
"
extensions,pgp_sym_decrypt_bytea,"bytea, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_sym_decrypt_bytea(bytea, text)
 RETURNS bytea
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_sym_decrypt_bytea$function$
"
extensions,pgp_sym_encrypt,"text, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_sym_encrypt(text, text)
 RETURNS bytea
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_sym_encrypt_text$function$
"
extensions,pgp_sym_encrypt,"text, text, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_sym_encrypt(text, text, text)
 RETURNS bytea
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_sym_encrypt_text$function$
"
extensions,pgp_sym_encrypt_bytea,"bytea, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_sym_encrypt_bytea(bytea, text)
 RETURNS bytea
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_sym_encrypt_bytea$function$
"
extensions,pgp_sym_encrypt_bytea,"bytea, text, text",bytea,false,false,c,"CREATE OR REPLACE FUNCTION extensions.pgp_sym_encrypt_bytea(bytea, text, text)
 RETURNS bytea
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/pgcrypto', $function$pgp_sym_encrypt_bytea$function$
"
extensions,pgrst_ddl_watch,,event_trigger,false,false,plpgsql,"CREATE OR REPLACE FUNCTION extensions.pgrst_ddl_watch()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN SELECT * FROM pg_event_trigger_ddl_commands()
  LOOP
    IF cmd.command_tag IN (
      'CREATE SCHEMA', 'ALTER SCHEMA'
    , 'CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO', 'ALTER TABLE'
    , 'CREATE FOREIGN TABLE', 'ALTER FOREIGN TABLE'
    , 'CREATE VIEW', 'ALTER VIEW'
    , 'CREATE MATERIALIZED VIEW', 'ALTER MATERIALIZED VIEW'
    , 'CREATE FUNCTION', 'ALTER FUNCTION'
    , 'CREATE TRIGGER'
    , 'CREATE TYPE', 'ALTER TYPE'
    , 'CREATE RULE'
    , 'COMMENT'
    )
    -- don't notify in case of CREATE TEMP table or other objects created on pg_temp
    AND cmd.schema_name is distinct from 'pg_temp'
    THEN
      NOTIFY pgrst, 'reload schema';
    END IF;
  END LOOP;
END; $function$
"
extensions,pgrst_drop_watch,,event_trigger,false,false,plpgsql,"CREATE OR REPLACE FUNCTION extensions.pgrst_drop_watch()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  obj record;
BEGIN
  FOR obj IN SELECT * FROM pg_event_trigger_dropped_objects()
  LOOP
    IF obj.object_type IN (
      'schema'
    , 'table'
    , 'foreign table'
    , 'view'
    , 'materialized view'
    , 'function'
    , 'trigger'
    , 'type'
    , 'rule'
    )
    AND obj.is_temporary IS false -- no pg_temp objects
    THEN
      NOTIFY pgrst, 'reload schema';
    END IF;
  END LOOP;
END; $function$
"
extensions,set_graphql_placeholder,,event_trigger,false,false,plpgsql,"CREATE OR REPLACE FUNCTION extensions.set_graphql_placeholder()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
    DECLARE
    graphql_is_dropped bool;
    BEGIN
    graphql_is_dropped = (
        SELECT ev.schema_name = 'graphql_public'
        FROM pg_event_trigger_dropped_objects() AS ev
        WHERE ev.schema_name = 'graphql_public'
    );

    IF graphql_is_dropped
    THEN
        create or replace function graphql_public.graphql(
            ""operationName"" text default null,
            query text default null,
            variables jsonb default null,
            extensions jsonb default null
        )
            returns jsonb
            language plpgsql
            set search_path to ''
        as $$
            DECLARE
                server_version float;
            BEGIN
                server_version = (SELECT (SPLIT_PART((select version()), ' ', 2))::float);

                IF server_version >= 14 THEN
                    RETURN jsonb_build_object(
                        'errors', jsonb_build_array(
                            jsonb_build_object(
                                'message', 'pg_graphql extension is not enabled.'
                            )
                        )
                    );
                ELSE
                    RETURN jsonb_build_object(
                        'errors', jsonb_build_array(
                            jsonb_build_object(
                                'message', 'pg_graphql is only available on projects running Postgres 14 onwards.'
                            )
                        )
                    );
                END IF;
            END;
        $$;
    END IF;

    END;
$function$
"
extensions,uuid_generate_v1,,uuid,false,false,c,"CREATE OR REPLACE FUNCTION extensions.uuid_generate_v1()
 RETURNS uuid
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/uuid-ossp', $function$uuid_generate_v1$function$
"
extensions,uuid_generate_v1mc,,uuid,false,false,c,"CREATE OR REPLACE FUNCTION extensions.uuid_generate_v1mc()
 RETURNS uuid
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/uuid-ossp', $function$uuid_generate_v1mc$function$
"
extensions,uuid_generate_v3,"namespace uuid, name text",uuid,false,false,c,"CREATE OR REPLACE FUNCTION extensions.uuid_generate_v3(namespace uuid, name text)
 RETURNS uuid
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/uuid-ossp', $function$uuid_generate_v3$function$
"
extensions,uuid_generate_v4,,uuid,false,false,c,"CREATE OR REPLACE FUNCTION extensions.uuid_generate_v4()
 RETURNS uuid
 LANGUAGE c
 PARALLEL SAFE STRICT
AS '$libdir/uuid-ossp', $function$uuid_generate_v4$function$
"
extensions,uuid_generate_v5,"namespace uuid, name text",uuid,false,false,c,"CREATE OR REPLACE FUNCTION extensions.uuid_generate_v5(namespace uuid, name text)
 RETURNS uuid
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/uuid-ossp', $function$uuid_generate_v5$function$
"
extensions,uuid_nil,,uuid,false,false,c,"CREATE OR REPLACE FUNCTION extensions.uuid_nil()
 RETURNS uuid
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/uuid-ossp', $function$uuid_nil$function$
"
extensions,uuid_ns_dns,,uuid,false,false,c,"CREATE OR REPLACE FUNCTION extensions.uuid_ns_dns()
 RETURNS uuid
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/uuid-ossp', $function$uuid_ns_dns$function$
"
extensions,uuid_ns_oid,,uuid,false,false,c,"CREATE OR REPLACE FUNCTION extensions.uuid_ns_oid()
 RETURNS uuid
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/uuid-ossp', $function$uuid_ns_oid$function$
"
extensions,uuid_ns_url,,uuid,false,false,c,"CREATE OR REPLACE FUNCTION extensions.uuid_ns_url()
 RETURNS uuid
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/uuid-ossp', $function$uuid_ns_url$function$
"
extensions,uuid_ns_x500,,uuid,false,false,c,"CREATE OR REPLACE FUNCTION extensions.uuid_ns_x500()
 RETURNS uuid
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/uuid-ossp', $function$uuid_ns_x500$function$
"
graphql_public,graphql,"""operationName"" text, query text, variables jsonb, extensions jsonb",jsonb,false,false,plpgsql,"CREATE OR REPLACE FUNCTION graphql_public.graphql(""operationName"" text DEFAULT NULL::text, query text DEFAULT NULL::text, variables jsonb DEFAULT NULL::jsonb, extensions jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
            DECLARE
                server_version float;
            BEGIN
                server_version = (SELECT (SPLIT_PART((select version()), ' ', 2))::float);

                IF server_version >= 14 THEN
                    RETURN jsonb_build_object(
                        'errors', jsonb_build_array(
                            jsonb_build_object(
                                'message', 'pg_graphql extension is not enabled.'
                            )
                        )
                    );
                ELSE
                    RETURN jsonb_build_object(
                        'errors', jsonb_build_array(
                            jsonb_build_object(
                                'message', 'pg_graphql is only available on projects running Postgres 14 onwards.'
                            )
                        )
                    );
                END IF;
            END;
        $function$
"
pgbouncer,get_auth,p_usename text,"TABLE(username text, password text)",true,false,plpgsql,"CREATE OR REPLACE FUNCTION pgbouncer.get_auth(p_usename text)
 RETURNS TABLE(username text, password text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  BEGIN
      RAISE DEBUG 'PgBouncer auth request: %', p_usename;

      RETURN QUERY
      SELECT
          rolname::text,
          CASE WHEN rolvaliduntil < now()
              THEN null
              ELSE rolpassword::text
          END
      FROM pg_authid
      WHERE rolname=$1 and rolcanlogin;
  END;
  $function$
"
public,create_organization_with_owner,"p_name text, p_username text, p_description text, p_logo_url text, p_city text, p_website_url text",uuid,true,false,plpgsql,"CREATE OR REPLACE FUNCTION public.create_organization_with_owner(p_name text, p_username text DEFAULT NULL::text, p_description text DEFAULT NULL::text, p_logo_url text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_website_url text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid;
  v_org_id uuid;
  v_website text;
BEGIN
  v_user := auth.uid();

  IF v_user IS NULL THEN
    RAISE EXCEPTION 'You must be signed in.';
  END IF;

  IF nullif(trim(p_name), '') IS NULL THEN
    RAISE EXCEPTION 'Organization name is required.';
  END IF;

  v_website := nullif(trim(p_website_url), '');

  IF v_website IS NOT NULL
     AND v_website !~* '^https?://'
  THEN
    v_website := 'https://' || v_website;
  END IF;

  INSERT INTO public.organizations (
    name,
    username,
    description,
    logo_url,
    city,
    website_url,
    status,
    owner_id
  )
  VALUES (
    trim(p_name),
    nullif(lower(trim(p_username)), ''),
    nullif(trim(p_description), ''),
    p_logo_url,
    nullif(trim(p_city), ''),
    v_website,
    'active'::public.organization_status,
    v_user
  )
  RETURNING id INTO v_org_id;

  RETURN v_org_id;
END;
$function$
"
public,create_organization_with_owner,"p_name text, p_username text, p_description text, p_logo_url text, p_city text",uuid,true,false,plpgsql,"CREATE OR REPLACE FUNCTION public.create_organization_with_owner(p_name text, p_username text DEFAULT NULL::text, p_description text DEFAULT NULL::text, p_logo_url text DEFAULT NULL::text, p_city text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid;
  v_org_id uuid;
BEGIN
  v_user := auth.uid();

  IF v_user IS NULL THEN
    RAISE EXCEPTION 'You must be signed in.';
  END IF;

  IF nullif(trim(p_name), '') IS NULL THEN
    RAISE EXCEPTION 'Organization name is required.';
  END IF;

  INSERT INTO public.organizations (
    name,
    username,
    description,
    logo_url,
    city,
    status,
    owner_id
  )
  VALUES (
    trim(p_name),
    nullif(lower(trim(p_username)), ''),
    nullif(trim(p_description), ''),
    p_logo_url,
    nullif(trim(p_city), ''),
    'active'::public.organization_status,
    v_user
  )
  RETURNING id INTO v_org_id;

  RETURN v_org_id;
END;
$function$
"
public,create_room_with_owner,"p_name text, p_description text, p_category_id uuid, p_room_type text, p_visibility text, p_expires_at timestamp with time zone, p_max_participants integer",uuid,true,false,plpgsql,"CREATE OR REPLACE FUNCTION public.create_room_with_owner(p_name text, p_description text DEFAULT NULL::text, p_category_id uuid DEFAULT NULL::uuid, p_room_type text DEFAULT 'temporary'::text, p_visibility text DEFAULT 'public'::text, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_max_participants integer DEFAULT 50)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid;
  v_room_id uuid;
BEGIN
  v_user := auth.uid();

  IF v_user IS NULL THEN
    RAISE EXCEPTION 'You must be signed in.';
  END IF;

  IF nullif(trim(p_name), '') IS NULL THEN
    RAISE EXCEPTION 'Room name is required.';
  END IF;

  IF p_room_type NOT IN ('temporary', 'permanent') THEN
    RAISE EXCEPTION 'Invalid room type.';
  END IF;

  IF p_visibility NOT IN ('public', 'private') THEN
    RAISE EXCEPTION 'Invalid room visibility.';
  END IF;

  IF p_max_participants < 2 OR p_max_participants > 1000 THEN
    RAISE EXCEPTION 'Maximum participants must be between 2 and 1000.';
  END IF;

  IF p_room_type = 'temporary' AND p_expires_at IS NULL THEN
    RAISE EXCEPTION 'Temporary rooms require an expiry time.';
  END IF;

  INSERT INTO public.rooms (
    creator_id,
    category_id,
    name,
    description,
    room_type,
    visibility,
    status,
    start_time,
    expires_at,
    max_participants,
    current_participants
  )
  VALUES (
    v_user,
    p_category_id,
    trim(p_name),
    nullif(trim(p_description), ''),
    p_room_type::public.room_type,
    p_visibility::public.room_visibility,
    'active'::public.room_status,
    now(),
    CASE
      WHEN p_room_type = 'temporary' THEN p_expires_at
      ELSE NULL
    END,
    p_max_participants,
    1
  )
  RETURNING id INTO v_room_id;

  INSERT INTO public.room_members (
    room_id,
    user_id
  )
  VALUES (
    v_room_id,
    v_user
  );

  RETURN v_room_id;
END;
$function$
"
public,get_or_create_direct_chat,target_user_id uuid,uuid,true,false,plpgsql,"CREATE OR REPLACE FUNCTION public.get_or_create_direct_chat(target_user_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  current_user_id uuid;
  existing_chat_id uuid;
  new_chat_id uuid;
  lock_key bigint;
BEGIN
  current_user_id := auth.uid();

  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF target_user_id IS NULL THEN
    RAISE EXCEPTION 'Target user is required';
  END IF;

  IF target_user_id = current_user_id THEN
    RAISE EXCEPTION 'You cannot start a private chat with yourself';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = target_user_id
      AND p.status <> 'deleted'::user_status
  ) THEN
    RAISE EXCEPTION 'User not found';
  END IF;

  lock_key := hashtextextended(
    LEAST(current_user_id::text, target_user_id::text)
      || ':'
      || GREATEST(current_user_id::text, target_user_id::text),
    0
  );

  PERFORM pg_advisory_xact_lock(lock_key);

  SELECT pc.id
  INTO existing_chat_id
  FROM public.private_chats pc
  JOIN public.private_chat_members pcm1
    ON pcm1.chat_id = pc.id
   AND pcm1.user_id = current_user_id
  JOIN public.private_chat_members pcm2
    ON pcm2.chat_id = pc.id
   AND pcm2.user_id = target_user_id
  WHERE pc.chat_type = 'direct'::conversation_type
  GROUP BY pc.id
  HAVING COUNT(*) = 2
  LIMIT 1;

  IF existing_chat_id IS NOT NULL THEN
    RETURN existing_chat_id;
  END IF;

  INSERT INTO public.private_chats (
    chat_type,
    created_by
  )
  VALUES (
    'direct'::conversation_type,
    current_user_id
  )
  RETURNING id INTO new_chat_id;

  INSERT INTO public.private_chat_members (
    chat_id,
    user_id,
    role
  )
  VALUES
    (new_chat_id, current_user_id, 'member'),
    (new_chat_id, target_user_id, 'member');

  RETURN new_chat_id;
END;
$function$
"
public,get_organization_recommendations,p_limit integer,"TABLE(id uuid, name text, username text, description text, logo_url text, city text, is_verified boolean, shared_interests bigint)",true,false,sql,"CREATE OR REPLACE FUNCTION public.get_organization_recommendations(p_limit integer DEFAULT 5)
 RETURNS TABLE(id uuid, name text, username text, description text, logo_url text, city text, is_verified boolean, shared_interests bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    o.id,
    o.name,
    o.username,
    o.description,
    o.logo_url,
    o.city,
    o.is_verified,

    count(ui.interest_id)
      filter (
        where ui.interest_id is not null
      ) as shared_interests

  from public.organizations o

  left join public.organization_interests oi
    on oi.organization_id = o.id

  left join public.user_interests ui
    on ui.interest_id = oi.interest_id
   and ui.user_id = (select auth.uid())

  left join public.user_follows f
    on f.follower_id = (select auth.uid())
   and f.followed_organization_id = o.id

  where
    o.status = 'active'::organization_status
    and f.id is null

  group by
    o.id,
    o.name,
    o.username,
    o.description,
    o.logo_url,
    o.city,
    o.is_verified

  order by
    shared_interests desc,
    o.created_at desc

  limit least(
    greatest(coalesce(p_limit, 5), 1),
    20
  );
$function$
"
public,get_people_recommendations,p_limit integer,"TABLE(id uuid, display_name text, username text, profile_photo_url text, shared_interests bigint)",true,false,sql,"CREATE OR REPLACE FUNCTION public.get_people_recommendations(p_limit integer DEFAULT 5)
 RETURNS TABLE(id uuid, display_name text, username text, profile_photo_url text, shared_interests bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    p.id,
    p.display_name,
    p.username,
    p.profile_photo_url,

    count(ui.interest_id)
      filter (
        where ui.interest_id is not null
      ) as shared_interests

  from public.profiles p

  left join public.user_interests ui
    on ui.user_id = p.id
   and ui.interest_id in (
     select ui_current.interest_id
     from public.user_interests ui_current
     where ui_current.user_id = (select auth.uid())
   )

  left join public.user_follows f
    on f.follower_id = (select auth.uid())
   and f.followed_user_id = p.id

  where
    p.id <> (select auth.uid())
    and p.status = 'active'::user_status
    and f.id is null

  group by
    p.id,
    p.display_name,
    p.username,
    p.profile_photo_url

  order by
    shared_interests desc,
    p.created_at desc

  limit least(
    greatest(coalesce(p_limit, 5), 1),
    20
  );
$function$
"
public,get_recommended_rooms,p_limit integer,"TABLE(id uuid, name text, description text, category_id uuid, category_name text, room_type room_type, visibility room_visibility, status room_status, max_participants integer, current_participants integer, trending_score numeric, matched_interests bigint)",false,false,sql,"CREATE OR REPLACE FUNCTION public.get_recommended_rooms(p_limit integer DEFAULT 20)
 RETURNS TABLE(id uuid, name text, description text, category_id uuid, category_name text, room_type room_type, visibility room_visibility, status room_status, max_participants integer, current_participants integer, trending_score numeric, matched_interests bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select
    r.id,
    r.name,
    r.description,
    r.category_id,
    rc.name as category_name,
    r.room_type,
    r.visibility,
    r.status,
    r.max_participants,
    r.current_participants,
    r.trending_score,

    count(ui.interest_id)
      filter (where ui.interest_id is not null) as matched_interests

  from public.rooms r

  left join public.room_categories rc
    on rc.id = r.category_id

  left join public.room_interests ri
    on ri.room_id = r.id

  left join public.user_interests ui
    on ui.interest_id = ri.interest_id
   and ui.user_id = (select auth.uid())

  where
    r.status = 'active'::room_status
    and r.visibility = 'public'::room_visibility
    and (
      r.room_type = 'permanent'::room_type
      or r.expires_at is null
      or r.expires_at > now()
    )

  group by
    r.id,
    r.name,
    r.description,
    r.category_id,
    rc.name,
    r.room_type,
    r.visibility,
    r.status,
    r.max_participants,
    r.current_participants,
    r.trending_score

  order by
    matched_interests desc,
    r.trending_score desc,
    r.current_participants desc,
    r.created_at desc

  limit least(
    greatest(coalesce(p_limit, 20), 1),
    50
  );
$function$
"
public,handle_new_user,,trigger,true,false,plpgsql,"CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin

  insert into public.profiles (id)
  values (new.id)
  on conflict (id) do nothing;

  insert into public.user_levels (user_id, level_id, xp)
  values (
    new.id,
    (select id from public.levels where level_number = 1 limit 1),
    0
  )
  on conflict (user_id) do nothing;

  return new;
end;
$function$
"
public,is_admin,,boolean,true,false,sql,"CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and status = 'active'
  );
$function$
"
public,rls_auto_enable,,event_trigger,true,false,plpgsql,"CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$
"
public,set_updated_at,,trigger,false,false,plpgsql,"CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$
"
realtime,apply_rls,"wal jsonb, max_record_bytes integer",SETOF realtime.wal_rls,false,false,plpgsql,"CREATE OR REPLACE FUNCTION realtime.apply_rls(wal jsonb, max_record_bytes integer DEFAULT (1024 * 1024))
 RETURNS SETOF realtime.wal_rls
 LANGUAGE plpgsql
AS $function$
declare
    -- Regclass of the table e.g. public.notes
    entity_ regclass = (quote_ident(wal ->> 'schema') || '.' || quote_ident(wal ->> 'table'))::regclass;

    -- I, U, D, T: insert, update ...
    action realtime.action = (
        case wal ->> 'action'
            when 'I' then 'INSERT'
            when 'U' then 'UPDATE'
            when 'D' then 'DELETE'
            else 'ERROR'
        end
    );

    -- Is row level security enabled for the table
    is_rls_enabled bool = relrowsecurity from pg_class where oid = entity_;

    subscriptions realtime.subscription[] = array_agg(subs)
        from
            realtime.subscription subs
        where
            subs.entity = entity_
            -- Filter by action early - only get subscriptions interested in this action
            -- action_filter column can be: '*' (all), 'INSERT', 'UPDATE', or 'DELETE'
            and (subs.action_filter = '*' or subs.action_filter = action::text);

    -- Subscription vars
    working_role regrole;
    working_selected_columns text[];
    claimed_role regrole;
    claims jsonb;

    subscription_id uuid;
    subscription_has_access bool;
    visible_to_subscription_ids uuid[] = '{}';

    -- structured info for wal's columns
    columns realtime.wal_column[];
    -- previous identity values for update/delete
    old_columns realtime.wal_column[];

    error_record_exceeds_max_size boolean = octet_length(wal::text) > max_record_bytes;

    -- Primary jsonb output for record
    output jsonb;

    -- Loop record for iterating unique roles (outer loop)
    role_record record;
    -- Loop record for iterating unique selected_columns within a role (inner loop)
    cols_record record;
    -- Subscription ids visible at the role level (before fanning out by selected_columns)
    visible_role_sub_ids uuid[] = '{}';

begin
    perform set_config('role', null, true);

    columns =
        array_agg(
            (
                x->>'name',
                x->>'type',
                x->>'typeoid',
                realtime.cast(
                    (x->'value') #>> '{}',
                    coalesce(
                        (x->>'typeoid')::regtype, -- null when wal2json version <= 2.4
                        (x->>'type')::regtype
                    )
                ),
                (pks ->> 'name') is not null,
                true
            )::realtime.wal_column
        )
        from
            jsonb_array_elements(wal -> 'columns') x
            left join jsonb_array_elements(wal -> 'pk') pks
                on (x ->> 'name') = (pks ->> 'name');

    old_columns =
        array_agg(
            (
                x->>'name',
                x->>'type',
                x->>'typeoid',
                realtime.cast(
                    (x->'value') #>> '{}',
                    coalesce(
                        (x->>'typeoid')::regtype, -- null when wal2json version <= 2.4
                        (x->>'type')::regtype
                    )
                ),
                (pks ->> 'name') is not null,
                true
            )::realtime.wal_column
        )
        from
            jsonb_array_elements(wal -> 'identity') x
            left join jsonb_array_elements(wal -> 'pk') pks
                on (x ->> 'name') = (pks ->> 'name');

    for role_record in
        select claims_role
        from (select distinct claims_role from unnest(subscriptions)) t
        order by claims_role::text
    loop
        working_role := role_record.claims_role;

        -- Update `is_selectable` for columns and old_columns (once per role)
        columns =
            array_agg(
                (
                    c.name,
                    c.type_name,
                    c.type_oid,
                    c.value,
                    c.is_pkey,
                    pg_catalog.has_column_privilege(working_role, entity_, c.name, 'SELECT')
                )::realtime.wal_column
            )
            from
                unnest(columns) c;

        old_columns =
                array_agg(
                    (
                        c.name,
                        c.type_name,
                        c.type_oid,
                        c.value,
                        c.is_pkey,
                        pg_catalog.has_column_privilege(working_role, entity_, c.name, 'SELECT')
                    )::realtime.wal_column
                )
                from
                    unnest(old_columns) c;

        if action <> 'DELETE' and count(1) = 0 from unnest(columns) c where c.is_pkey then
            -- Fan out 400 error per distinct selected_columns for this role
            for cols_record in
                select selected_columns
                from (select distinct selected_columns from unnest(subscriptions) s where s.claims_role = working_role) t
                order by coalesce(array_to_string(selected_columns, ','), '')
            loop
                working_selected_columns := cols_record.selected_columns;
                return next (
                    jsonb_build_object(
                        'schema', wal ->> 'schema',
                        'table', wal ->> 'table',
                        'type', action
                    ),
                    is_rls_enabled,
                    (select array_agg(s.subscription_id) from unnest(subscriptions) as s where s.claims_role = working_role and (s.selected_columns is not distinct from working_selected_columns)),
                    array['Error 400: Bad Request, no primary key']
                )::realtime.wal_rls;
            end loop;

        -- The claims role does not have SELECT permission to the primary key of entity
        elsif action <> 'DELETE' and sum(c.is_selectable::int) <> count(1) from unnest(columns) c where c.is_pkey then
            -- Fan out 401 error per distinct selected_columns for this role
            for cols_record in
                select selected_columns
                from (select distinct selected_columns from unnest(subscriptions) s where s.claims_role = working_role) t
                order by coalesce(array_to_string(selected_columns, ','), '')
            loop
                working_selected_columns := cols_record.selected_columns;
                return next (
                    jsonb_build_object(
                        'schema', wal ->> 'schema',
                        'table', wal ->> 'table',
                        'type', action
                    ),
                    is_rls_enabled,
                    (select array_agg(s.subscription_id) from unnest(subscriptions) as s where s.claims_role = working_role and (s.selected_columns is not distinct from working_selected_columns)),
                    array['Error 401: Unauthorized']
                )::realtime.wal_rls;
            end loop;

        else
            -- Create the prepared statement (once per role)
            if is_rls_enabled and action <> 'DELETE' then
                if (select 1 from pg_prepared_statements where name = 'walrus_rls_stmt' limit 1) > 0 then
                    deallocate walrus_rls_stmt;
                end if;
                execute realtime.build_prepared_statement_sql('walrus_rls_stmt', entity_, columns);
            end if;

            -- Collect all visible subscription IDs for this role (filter check + RLS check)
            visible_role_sub_ids = '{}';

            for subscription_id, claims in (
                    select
                        subs.subscription_id,
                        subs.claims
                    from
                        unnest(subscriptions) subs
                    where
                        subs.entity = entity_
                        and subs.claims_role = working_role
                        and (
                            realtime.is_visible_through_filters(columns, subs.filters)
                            or (
                              action = 'DELETE'
                              and realtime.is_visible_through_filters(old_columns, subs.filters)
                            )
                        )
            ) loop

                if not is_rls_enabled or action = 'DELETE' then
                    visible_role_sub_ids = visible_role_sub_ids || subscription_id;
                else
                    -- Check if RLS allows the role to see the record
                    perform
                        -- Trim leading and trailing quotes from working_role because set_config
                        -- doesn't recognize the role as valid if they are included
                        set_config('role', trim(both '""' from working_role::text), true),
                        set_config('request.jwt.claims', claims::text, true);

                    execute 'execute walrus_rls_stmt' into subscription_has_access;

                    -- Reset the role on every FOR..LOOP batch execution.
                    -- The first batch of 10 rows is pre-fetched using the current connection role (PG internal behaviour)
                    -- then we have to reset it again otherwise it would use the role defined in the `set_config` above
                    -- to fetch the remaining rows when rows>10, which could be a user-defined role that lacks execution grants.
                    -- The flow is:
                    --   1. run batch with conn role
                    --   2. set_config working_role
                    --   3. execute walrus
                    --   4. reset role (revert)
                    --   5. repeat
                    perform set_config('role', null, true);

                    if subscription_has_access then
                        visible_role_sub_ids = visible_role_sub_ids || subscription_id;
                    end if;
                end if;
            end loop;

            perform set_config('role', null, true);

            -- Inner loop: per distinct selected_columns for this role
            for cols_record in
                select selected_columns
                from (select distinct selected_columns from unnest(subscriptions) s where s.claims_role = working_role) t
                order by coalesce(array_to_string(selected_columns, ','), '')
            loop
                working_selected_columns := cols_record.selected_columns;

                output = jsonb_build_object(
                    'schema', wal ->> 'schema',
                    'table', wal ->> 'table',
                    'type', action,
                    'commit_timestamp', to_char(
                        ((wal ->> 'timestamp')::timestamptz at time zone 'utc'),
                        'YYYY-MM-DD""T""HH24:MI:SS.MS""Z""'
                    ),
                    'columns', (
                        select
                            jsonb_agg(
                                jsonb_build_object(
                                    'name', pa.attname,
                                    'type', pt.typname
                                )
                                order by pa.attnum asc
                            )
                        from
                            pg_attribute pa
                            join pg_type pt
                                on pa.atttypid = pt.oid
                            left join (
                                select unnest(conkey) as pkey_attnum
                                from pg_constraint
                                where conrelid = entity_ and contype = 'p'
                            ) pk on pk.pkey_attnum = pa.attnum
                        where
                            attrelid = entity_
                            and attnum > 0
                            and pg_catalog.has_column_privilege(working_role, entity_, pa.attname, 'SELECT')
                            and (working_selected_columns is null or pa.attname = any(working_selected_columns) or pk.pkey_attnum is not null)
                    )
                )
                -- Add ""record"" key for insert and update
                || case
                    when action in ('INSERT', 'UPDATE') then
                        jsonb_build_object(
                            'record',
                            (
                                select
                                    jsonb_object_agg(
                                        -- if unchanged toast, get column name and value from old record
                                        coalesce((c).name, (oc).name),
                                        case
                                            when (c).name is null then (oc).value
                                            else (c).value
                                        end
                                    )
                                from
                                    unnest(columns) c
                                    full outer join unnest(old_columns) oc
                                        on (c).name = (oc).name
                                where
                                    coalesce((c).is_selectable, (oc).is_selectable)
                                    and (working_selected_columns is null or coalesce((c).name, (oc).name) = any(working_selected_columns) or coalesce((c).is_pkey, (oc).is_pkey))
                                    and ( not error_record_exceeds_max_size or (octet_length((c).value::text) <= 64))
                            )
                        )
                    else '{}'::jsonb
                end
                -- Add ""old_record"" key for update and delete
                || case
                    when action = 'UPDATE' then
                        jsonb_build_object(
                                'old_record',
                                (
                                    select jsonb_object_agg((c).name, (c).value)
                                    from unnest(old_columns) c
                                    where
                                        (c).is_selectable
                                        and (working_selected_columns is null or (c).name = any(working_selected_columns) or (c).is_pkey)
                                        and ( not error_record_exceeds_max_size or (octet_length((c).value::text) <= 64))
                                )
                            )
                    when action = 'DELETE' then
                        jsonb_build_object(
                            'old_record',
                            (
                                select jsonb_object_agg((c).name, (c).value)
                                from unnest(old_columns) c
                                where
                                    (c).is_selectable
                                    and (working_selected_columns is null or (c).name = any(working_selected_columns) or (c).is_pkey)
                                    and ( not error_record_exceeds_max_size or (octet_length((c).value::text) <= 64))
                                    and ( not is_rls_enabled or (c).is_pkey ) -- if RLS enabled, we can't secure deletes so filter to pkey
                            )
                        )
                    else '{}'::jsonb
                end;

                -- Filter visible_role_sub_ids to those matching the current selected_columns group
                visible_to_subscription_ids = coalesce(
                    (
                        select array_agg(s.subscription_id)
                        from unnest(subscriptions) s
                        where s.claims_role = working_role
                          and (s.selected_columns is not distinct from working_selected_columns)
                          and s.subscription_id = any(visible_role_sub_ids)
                    ),
                    '{}'::uuid[]
                );

                return next (
                    output,
                    is_rls_enabled,
                    visible_to_subscription_ids,
                    case
                        when error_record_exceeds_max_size then array['Error 413: Payload Too Large']
                        else '{}'
                    end
                )::realtime.wal_rls;
            end loop;

        end if;
    end loop;

    perform set_config('role', null, true);
end;
$function$
"
realtime,broadcast_changes,"topic_name text, event_name text, operation text, table_name text, table_schema text, new record, old record, level text",void,false,false,plpgsql,"CREATE OR REPLACE FUNCTION realtime.broadcast_changes(topic_name text, event_name text, operation text, table_name text, table_schema text, new record, old record, level text DEFAULT 'ROW'::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    -- Declare a variable to hold the JSONB representation of the row
    row_data jsonb := '{}'::jsonb;
BEGIN
    IF level = 'STATEMENT' THEN
        RAISE EXCEPTION 'function can only be triggered for each row, not for each statement';
    END IF;
    -- Check the operation type and handle accordingly
    IF operation = 'INSERT' OR operation = 'UPDATE' OR operation = 'DELETE' THEN
        row_data := jsonb_build_object('old_record', OLD, 'record', NEW, 'operation', operation, 'table', table_name, 'schema', table_schema);
        PERFORM realtime.send (row_data, event_name, topic_name);
    ELSE
        RAISE EXCEPTION 'Unexpected operation type: %', operation;
    END IF;
EXCEPTION
    WHEN OTHERS THEN
        RAISE EXCEPTION 'Failed to process the row: %', SQLERRM;
END;

$function$
"
realtime,build_prepared_statement_sql,"prepared_statement_name text, entity regclass, columns realtime.wal_column[]",text,false,false,sql,"CREATE OR REPLACE FUNCTION realtime.build_prepared_statement_sql(prepared_statement_name text, entity regclass, columns realtime.wal_column[])
 RETURNS text
 LANGUAGE sql
AS $function$
      /*
      Builds a sql string that, if executed, creates a prepared statement to
      tests retrive a row from *entity* by its primary key columns.
      Example
          select realtime.build_prepared_statement_sql('public.notes', '{""id""}'::text[], '{""bigint""}'::text[])
      */
          select
      'prepare ' || prepared_statement_name || ' as
          select
              exists(
                  select
                      1
                  from
                      ' || entity || '
                  where
                      ' || string_agg(quote_ident(pkc.name) || '=' || quote_nullable(pkc.value #>> '{}') , ' and ') || '
              )'
          from
              unnest(columns) pkc
          where
              pkc.is_pkey
          group by
              entity
      $function$
"
realtime,cast,"val text, type_ regtype",jsonb,false,false,plpgsql,"CREATE OR REPLACE FUNCTION realtime.""cast""(val text, type_ regtype)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
declare
  res jsonb;
begin
  if type_::text = 'bytea' then
    return to_jsonb(val);
  end if;
  execute format('select to_jsonb(%L::'|| type_::text || ')', val) into res;
  return res;
end
$function$
"
realtime,check_equality_op,"op realtime.equality_op, type_ regtype, val_1 text, val_2 text",boolean,false,false,plpgsql,"CREATE OR REPLACE FUNCTION realtime.check_equality_op(op realtime.equality_op, type_ regtype, val_1 text, val_2 text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
/*
Casts *val_1* and *val_2* as type *type_* and check the *op* condition for truthiness
*/
declare
    op_symbol text = (
        case
            when op = 'eq' then '='
            when op = 'neq' then '!='
            when op = 'lt' then '<'
            when op = 'lte' then '<='
            when op = 'gt' then '>'
            when op = 'gte' then '>='
            when op = 'in' then '= any'
            else 'UNKNOWN OP'
        end
    );
    res boolean;
begin
    execute format(
        'select %L::'|| type_::text || ' ' || op_symbol
        || ' ( %L::'
        || (
            case
                when op = 'in' then type_::text || '[]'
                else type_::text end
        )
        || ')', val_1, val_2) into res;
    return res;
end;
$function$
"
realtime,check_equality_op,"op realtime.equality_op, type_ regtype, val_1 text, val_2 text, negate boolean",boolean,false,false,plpgsql,"CREATE OR REPLACE FUNCTION realtime.check_equality_op(op realtime.equality_op, type_ regtype, val_1 text, val_2 text, negate boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
AS $function$
declare
    op_symbol text;
    res boolean;
begin
    -- IS DISTINCT FROM / IS NOT DISTINCT FROM: infix, both sides typed literals
    if op = 'isdistinct' then
        execute format(
            'select %L::%s %s %L::%s',
            val_1,
            type_::text,
            case when negate then 'IS NOT DISTINCT FROM' else 'IS DISTINCT FROM' end,
            val_2,
            type_::text
        ) into res;
        return res;
    end if;

    -- IS requires a keyword RHS (NULL, TRUE, FALSE, UNKNOWN), not a typed literal
    if op = 'is' then
        if val_2 not in ('null', 'true', 'false', 'unknown') then
            raise exception 'invalid value for is filter: must be null, true, false, or unknown';
        end if;
        execute format(
            'select %L::%s %s %s',
            val_1,
            type_::text,
            case when negate then 'IS NOT' else 'IS' end,
            upper(val_2)
        ) into res;
        return res;
    end if;

    op_symbol = case
        when op = 'eq'    then '='
        when op = 'neq'   then '!='
        when op = 'lt'    then '<'
        when op = 'lte'   then '<='
        when op = 'gt'    then '>'
        when op = 'gte'   then '>='
        when op = 'in'    then '= any'
        when op = 'like'   then 'LIKE'
        when op = 'ilike'  then 'ILIKE'
        when op = 'match'  then '~'
        when op = 'imatch' then '~*'
        else null
    end;

    if op_symbol is null then
        raise exception 'unsupported equality operator: %', op::text;
    end if;

    execute format(
        'select %L::%s %s (%L::%s)',
        val_1,
        type_::text,
        op_symbol,
        val_2,
        case when op = 'in' then type_::text || '[]' else type_::text end
    ) into res;

    return case when negate then not res else res end;
end;
$function$
"
realtime,is_visible_through_filters,"columns realtime.wal_column[], filters realtime.user_defined_filter[]",boolean,false,false,sql,"CREATE OR REPLACE FUNCTION realtime.is_visible_through_filters(columns realtime.wal_column[], filters realtime.user_defined_filter[])
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
    select
        filters is null
        or array_length(filters, 1) is null
        or coalesce(
            count(col.name) = count(1)
            and sum(
                realtime.check_equality_op(
                    op:=f.op,
                    type_:=coalesce(col.type_oid::regtype, col.type_name::regtype),
                    val_1:=col.value #>> '{}',
                    val_2:=f.value,
                    negate:=coalesce(f.negate, false)
                )::int
            ) filter (where col.name is not null) = count(col.name),
            false
        )
    from
        unnest(filters) f
        left join unnest(columns) col
            on f.column_name = col.name;
$function$
"
realtime,list_changes,"publication name, slot_name name, max_changes integer, max_record_bytes integer","TABLE(wal jsonb, is_rls_enabled boolean, subscription_ids uuid[], errors text[], slot_changes_count bigint)",false,false,sql,"CREATE OR REPLACE FUNCTION realtime.list_changes(publication name, slot_name name, max_changes integer, max_record_bytes integer)
 RETURNS TABLE(wal jsonb, is_rls_enabled boolean, subscription_ids uuid[], errors text[], slot_changes_count bigint)
 LANGUAGE sql
 SET log_min_messages TO 'fatal'
AS $function$
  WITH pub AS (
    SELECT
      concat_ws(
        ',',
        CASE WHEN bool_or(pubinsert) THEN 'insert' ELSE NULL END,
        CASE WHEN bool_or(pubupdate) THEN 'update' ELSE NULL END,
        CASE WHEN bool_or(pubdelete) THEN 'delete' ELSE NULL END
      ) AS w2j_actions,
      coalesce(
        string_agg(
          realtime.quote_wal2json(format('%I.%I', schemaname, tablename)::regclass),
          ','
        ) filter (WHERE ppt.tablename IS NOT NULL),
        ''
      ) AS w2j_add_tables
    FROM pg_publication pp
    LEFT JOIN pg_publication_tables ppt ON pp.pubname = ppt.pubname
    WHERE pp.pubname = publication
    GROUP BY pp.pubname
    LIMIT 1
  ),
  -- MATERIALIZED ensures pg_logical_slot_get_changes is called exactly once
  w2j AS MATERIALIZED (
    SELECT x.*, pub.w2j_add_tables
    FROM pub,
         pg_logical_slot_get_changes(
           slot_name, null, max_changes,
           'include-pk', 'true',
           'include-transaction', 'false',
           'include-timestamp', 'true',
           'include-type-oids', 'true',
           'format-version', '2',
           'actions', pub.w2j_actions,
           'add-tables', pub.w2j_add_tables
         ) x
  ),
  slot_count AS (
    SELECT count(*)::bigint AS cnt
    FROM w2j
    WHERE w2j.w2j_add_tables <> ''
  ),
  rls_filtered AS (
    SELECT xyz.wal, xyz.is_rls_enabled, xyz.subscription_ids, xyz.errors
    FROM w2j,
         realtime.apply_rls(
           wal := w2j.data::jsonb,
           max_record_bytes := max_record_bytes
         ) xyz(wal, is_rls_enabled, subscription_ids, errors)
    WHERE w2j.w2j_add_tables <> ''
      AND xyz.subscription_ids[1] IS NOT NULL
  )
  SELECT rf.wal, rf.is_rls_enabled, rf.subscription_ids, rf.errors, sc.cnt
  FROM rls_filtered rf, slot_count sc

  UNION ALL

  SELECT null, null, null, null, sc.cnt
  FROM slot_count sc
  WHERE NOT EXISTS (SELECT 1 FROM rls_filtered)
$function$
"
realtime,quote_wal2json,entity regclass,text,false,false,sql,"CREATE OR REPLACE FUNCTION realtime.quote_wal2json(entity regclass)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE STRICT
AS $function$
  SELECT
    realtime.wal2json_escape_identifier(nsp.nspname::text)
    || '.'
    || realtime.wal2json_escape_identifier(pc.relname::text)
  FROM pg_class pc
  JOIN pg_namespace nsp ON pc.relnamespace = nsp.oid
  WHERE pc.oid = entity
$function$
"
realtime,send,"payload jsonb, event text, topic text, private boolean",void,false,false,plpgsql,"CREATE OR REPLACE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  generated_id uuid;
  final_payload jsonb;
BEGIN
  BEGIN
    generated_id := gen_random_uuid();

    -- Check if payload has an 'id' key, if not, add the generated UUID
    IF payload ? 'id' THEN
      final_payload := payload;
    ELSE
      final_payload := jsonb_set(payload, '{id}', to_jsonb(generated_id));
    END IF;

    -- Set the topic configuration
    EXECUTE format('SET LOCAL realtime.topic TO %L', topic);

    INSERT INTO realtime.messages (id, payload, event, topic, private, extension)
    VALUES (generated_id, final_payload, event, topic, private, 'broadcast');
  EXCEPTION
    WHEN OTHERS THEN
      RAISE WARNING 'WarnSendingBroadcastMessage: %', SQLERRM;
  END;
END;
$function$
"
realtime,send_binary,"payload bytea, event text, topic text, private boolean",void,false,false,plpgsql,"CREATE OR REPLACE FUNCTION realtime.send_binary(payload bytea, event text, topic text, private boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  generated_id uuid;
BEGIN
  BEGIN
    generated_id := gen_random_uuid();

    EXECUTE format('SET LOCAL realtime.topic TO %L', topic);

    INSERT INTO realtime.messages (id, binary_payload, event, topic, private, extension)
    VALUES (generated_id, payload, event, topic, private, 'broadcast');
  EXCEPTION
    WHEN OTHERS THEN
      RAISE WARNING 'WarnSendingBroadcastMessage: %', SQLERRM;
  END;
END;
$function$
"
realtime,subscription_check_filters,,trigger,false,false,plpgsql,"CREATE OR REPLACE FUNCTION realtime.subscription_check_filters()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
declare
    col_names text[] = coalesce(
            array_agg(a.attname order by a.attnum),
            '{}'::text[]
        )
        from
            pg_catalog.pg_attribute a
        where
            a.attrelid = new.entity
            and a.attnum > 0
            and not a.attisdropped
            and pg_catalog.has_column_privilege(
                (new.claims ->> 'role'),
                a.attrelid,
                a.attnum,
                'SELECT'
            );
    filter realtime.user_defined_filter;
    col_type regtype;
    in_val jsonb;
    selected_col text;
begin
    for filter in select * from unnest(new.filters) loop
        if not filter.column_name = any(col_names) then
            raise exception 'invalid column for filter %', filter.column_name;
        end if;

        col_type = (
            select atttypid::regtype
            from pg_catalog.pg_attribute
            where attrelid = new.entity
                  and attname = filter.column_name
        );
        if col_type is null then
            raise exception 'failed to lookup type for column %', filter.column_name;
        end if;

        if filter.op = 'in'::realtime.equality_op then
            in_val = realtime.cast(filter.value, (col_type::text || '[]')::regtype);
            if coalesce(jsonb_array_length(in_val), 0) > 100 then
                raise exception 'too many values for `in` filter. Maximum 100';
            end if;
        elsif filter.op = 'is'::realtime.equality_op then
            -- `is` requires a keyword RHS rather than a typed literal
            if filter.value not in ('null', 'true', 'false', 'unknown') then
                raise exception 'invalid value for is filter: must be null, true, false, or unknown';
            end if;
            -- IS NULL works for any type, but IS TRUE/FALSE/UNKNOWN require a boolean
            -- operand. Reject the non-null keywords on non-boolean columns here so they
            -- don't abort apply_rls at WAL time.
            if filter.value <> 'null' and col_type <> 'boolean'::regtype then
                raise exception 'is % filter requires a boolean column, got %', filter.value, col_type::text;
            end if;
        elsif filter.op in ('like'::realtime.equality_op, 'ilike'::realtime.equality_op) then
            -- like/ilike apply the text pattern operator (~~); reject column types that
            -- have no such operator instead of failing at WAL time
            if not exists (
                select 1 from pg_catalog.pg_operator
                where oprname = '~~' and oprleft = col_type
            ) then
                raise exception 'operator % requires a text-compatible column type, got %', filter.op::text, col_type::text;
            end if;
        elsif filter.op in ('match'::realtime.equality_op, 'imatch'::realtime.equality_op) then
            -- match/imatch apply the regex operators ~ / ~*; reject column types that have
            -- no such operator (e.g. integer) instead of failing at WAL time, mirroring the
            -- like/ilike guard above.
            if not exists (
                select 1 from pg_catalog.pg_operator
                where oprname = case when filter.op = 'imatch'::realtime.equality_op then '~*' else '~' end
                  and oprleft = col_type
                  and oprright = col_type
                  and oprresult = 'boolean'::regtype
            ) then
                raise exception 'operator % requires a text-compatible column type, got %', filter.op::text, col_type::text;
            end if;
            -- validate the regex eagerly so a bad pattern is rejected here, not inside
            -- apply_rls where it would abort the WAL stream for the entity
            begin
                perform '' ~ filter.value;
            exception when others then
                raise exception 'invalid regular expression for % filter: %', filter.op::text, sqlerrm;
            end;
        else
            -- eq/neq/lt/lte/gt/gte: value must be coercable to the type
            perform realtime.cast(filter.value, col_type);
        end if;
    end loop;

    if new.selected_columns is not null then
        for selected_col in select * from unnest(new.selected_columns) loop
            if not selected_col = any(col_names) then
                raise exception 'invalid column for select %', selected_col;
            end if;
        end loop;
    end if;

    -- Apply consistent order to filters so the unique constraint can't be tricked by a
    -- different filter order. negate is part of the sort key.
    new.filters = coalesce(
        array_agg(f order by f.column_name, f.op, f.value, f.negate),
        '{}'
    ) from unnest(new.filters) f;

    -- Normalize selected_columns order so ARRAY['a','b'] and ARRAY['b','a'] are treated
    -- as the same subscription group in apply_rls. Preserve an empty array as '{}'
    -- (""primary keys only"") so it stays distinct from NULL (""all columns""); array_agg
    -- over an empty set would otherwise collapse '{}' back to NULL.
    if new.selected_columns is not null then
        new.selected_columns = coalesce(
            (
                select array_agg(c order by c)
                from unnest(new.selected_columns) c
            ),
            '{}'::text[]
        );
    end if;

    return new;
end;
$function$
"
realtime,to_regrole,role_name text,regrole,false,false,sql,"CREATE OR REPLACE FUNCTION realtime.to_regrole(role_name text)
 RETURNS regrole
 LANGUAGE sql
 IMMUTABLE
AS $function$ select role_name::regrole $function$
"
realtime,topic,,text,false,false,sql,"CREATE OR REPLACE FUNCTION realtime.topic()
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
select nullif(current_setting('realtime.topic', true), '')::text;
$function$
"
realtime,wal2json_escape_identifier,name text,text,false,false,sql,"CREATE OR REPLACE FUNCTION realtime.wal2json_escape_identifier(name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE STRICT
AS $function$
  -- Prefix `\`, `,`, `.`, and any whitespace with `\`
  SELECT regexp_replace(name, '([\\,.[:space:]])', '\\\1', 'g')
$function$
"
storage,allow_any_operation,expected_operations text[],boolean,false,false,sql,"CREATE OR REPLACE FUNCTION storage.allow_any_operation(expected_operations text[])
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  WITH current_operation AS (
    SELECT storage.operation() AS raw_operation
  ),
  normalized AS (
    SELECT CASE
      WHEN raw_operation LIKE 'storage.%' THEN substr(raw_operation, 9)
      ELSE raw_operation
    END AS current_operation
    FROM current_operation
  )
  SELECT EXISTS (
    SELECT 1
    FROM normalized n
    CROSS JOIN LATERAL unnest(expected_operations) AS expected_operation
    WHERE expected_operation IS NOT NULL
      AND expected_operation <> ''
      AND n.current_operation = CASE
        WHEN expected_operation LIKE 'storage.%' THEN substr(expected_operation, 9)
        ELSE expected_operation
      END
  );
$function$
"
storage,allow_only_operation,expected_operation text,boolean,false,false,sql,"CREATE OR REPLACE FUNCTION storage.allow_only_operation(expected_operation text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  WITH current_operation AS (
    SELECT storage.operation() AS raw_operation
  ),
  normalized AS (
    SELECT
      CASE
        WHEN raw_operation LIKE 'storage.%' THEN substr(raw_operation, 9)
        ELSE raw_operation
      END AS current_operation,
      CASE
        WHEN expected_operation LIKE 'storage.%' THEN substr(expected_operation, 9)
        ELSE expected_operation
      END AS requested_operation
    FROM current_operation
  )
  SELECT CASE
    WHEN requested_operation IS NULL OR requested_operation = '' THEN FALSE
    ELSE COALESCE(current_operation = requested_operation, FALSE)
  END
  FROM normalized;
$function$
"
storage,can_insert_object,"bucketid text, name text, owner uuid, metadata jsonb",void,false,false,plpgsql,"CREATE OR REPLACE FUNCTION storage.can_insert_object(bucketid text, name text, owner uuid, metadata jsonb)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  INSERT INTO ""storage"".""objects"" (""bucket_id"", ""name"", ""owner"", ""metadata"") VALUES (bucketid, name, owner, metadata);
  -- hack to rollback the successful insert
  RAISE sqlstate 'PT200' using
  message = 'ROLLBACK',
  detail = 'rollback successful insert';
END
$function$
"
storage,enforce_bucket_lifecycle_service_role,,trigger,false,false,plpgsql,"CREATE OR REPLACE FUNCTION storage.enforce_bucket_lifecycle_service_role()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF current_user::text IS DISTINCT FROM TG_ARGV[0]
     AND (
       OLD.lifecycle_configuration IS DISTINCT FROM NEW.lifecycle_configuration
       OR OLD.lifecycle_configuration_generation IS DISTINCT FROM NEW.lifecycle_configuration_generation
     ) THEN
    -- AFTER runs only after caller RLS has accepted the proposed row. The API
    -- recognizes this specific error after rolling back its permission probe;
    -- direct non-service writes still fail and cannot persist the change.
    RAISE EXCEPTION 'bucket control columns may only be changed by the configured storage service role'
      USING ERRCODE = 'PST01',
            SCHEMA = TG_TABLE_SCHEMA,
            TABLE = TG_TABLE_NAME,
            CONSTRAINT = TG_NAME;
  END IF;

  RETURN NULL;
END;
$function$
"
storage,enforce_bucket_name_length,,trigger,false,false,plpgsql,"CREATE OR REPLACE FUNCTION storage.enforce_bucket_name_length()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
    if length(new.name) > 100 then
        raise exception 'bucket name ""%"" is too long (% characters). Max is 100.', new.name, length(new.name);
    end if;
    return new;
end;
$function$
"
storage,extension,name text,text,false,false,plpgsql,"CREATE OR REPLACE FUNCTION storage.extension(name text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
    _parts text[];
    _filename text;
BEGIN
    -- Split on ""/"" to get path segments
    SELECT string_to_array(name, '/') INTO _parts;
    -- Get the last path segment (the actual filename)
    SELECT _parts[array_length(_parts, 1)] INTO _filename;
    -- Extract extension: reverse, split on '.', then reverse again
    RETURN reverse(split_part(reverse(_filename), '.', 1));
END
$function$
"
storage,filename,name text,text,false,false,plpgsql,"CREATE OR REPLACE FUNCTION storage.filename(name text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
    _parts text[];
BEGIN
    SELECT string_to_array(name, '/') INTO _parts;
    RETURN _parts[array_length(_parts, 1)];
END
$function$
"
storage,foldername,name text,text[],false,false,plpgsql,"CREATE OR REPLACE FUNCTION storage.foldername(name text)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
    _parts text[];
BEGIN
    -- Split on ""/"" to get path segments
    SELECT string_to_array(name, '/') INTO _parts;
    -- Return everything except the last segment
    RETURN _parts[1 : array_length(_parts,1) - 1];
END
$function$
"
storage,get_common_prefix,"p_key text, p_prefix text, p_delimiter text",text,false,false,sql,"CREATE OR REPLACE FUNCTION storage.get_common_prefix(p_key text, p_prefix text, p_delimiter text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
SELECT CASE
    WHEN p_delimiter <> ''
         AND position(p_delimiter IN substring(p_key FROM length(p_prefix) + 1)) > 0
    THEN left(
        p_key,
        length(p_prefix)
            + position(p_delimiter IN substring(p_key FROM length(p_prefix) + 1))
            + length(p_delimiter) - 1
    )
    ELSE NULL
END;
$function$
"
storage,get_size_by_bucket,"noncurrent_versions text, delete_markers text","TABLE(size bigint, bucket_id text)",false,false,plpgsql,"CREATE OR REPLACE FUNCTION storage.get_size_by_bucket(noncurrent_versions text DEFAULT 'include'::text, delete_markers text DEFAULT 'include'::text)
 RETURNS TABLE(size bigint, bucket_id text)
 LANGUAGE plpgsql
 STABLE
AS $function$
BEGIN
    -- COALESCE first: NULL NOT IN (...) evaluates to NULL (not TRUE), so a
    -- bare NOT IN check silently leaves an explicit NULL argument unreset.
    noncurrent_versions := COALESCE(noncurrent_versions, 'include');
    delete_markers := COALESCE(delete_markers, 'include');
    IF noncurrent_versions NOT IN ('exclude', 'only', 'include') THEN
        noncurrent_versions := 'include';
    END IF;
    IF delete_markers NOT IN ('exclude', 'only', 'include') THEN
        delete_markers := 'include';
    END IF;

    return query
        select sum((metadata->>'size')::bigint)::bigint as size, obj.bucket_id
        from ""storage"".objects as obj
        where (noncurrent_versions != 'exclude' OR obj.archived_at IS NULL)
          and (noncurrent_versions != 'only' OR obj.archived_at IS NOT NULL)
          and (delete_markers != 'exclude' OR NOT obj.is_delete_marker)
          and (delete_markers != 'only' OR obj.is_delete_marker)
        group by obj.bucket_id;
END
$function$
"
storage,list_multipart_uploads_with_delimiter,"bucket_id text, prefix_param text, delimiter_param text, max_keys integer, next_key_token text, next_upload_token text, raw_prefix_param text","TABLE(key text, id text, created_at timestamp with time zone)",false,false,sql,"CREATE OR REPLACE FUNCTION storage.list_multipart_uploads_with_delimiter(bucket_id text, prefix_param text, delimiter_param text, max_keys integer DEFAULT 100, next_key_token text DEFAULT ''::text, next_upload_token text DEFAULT ''::text, raw_prefix_param text DEFAULT NULL::text)
 RETURNS TABLE(key text, id text, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE
AS $function$
WITH candidates AS (
    SELECT
        upload.key AS object_key,
        CASE
            WHEN position($3 IN substring(upload.key FROM length(coalesce($7, $2)) + 1)) > 0
            THEN left(
                upload.key,
                length(coalesce($7, $2))
                    + position($3 IN substring(upload.key FROM length(coalesce($7, $2)) + 1))
                    + length($3) - 1
            )
            ELSE upload.key
        END AS result_key,
        upload.id,
        upload.created_at,
        position($3 IN substring(upload.key FROM length(coalesce($7, $2)) + 1)) > 0 AS is_common_prefix
    FROM storage.s3_multipart_uploads AS upload
    WHERE upload.bucket_id = $1
      AND upload.key COLLATE ""C"" LIKE $2 || '%'
), filtered AS (
    SELECT candidate.*
    FROM candidates AS candidate
    WHERE $5 = ''
       OR candidate.result_key COLLATE ""C"" > $5
       OR (
           candidate.result_key COLLATE ""C"" = $5
           AND NOT candidate.is_common_prefix
           AND $6 <> ''
           -- A completed or aborted marker repeats the remaining same-key uploads.
           AND COALESCE(
               (candidate.created_at, candidate.id COLLATE ""C"") > (
                   SELECT marker.created_at, marker.id COLLATE ""C""
                   FROM storage.s3_multipart_uploads AS marker
                   WHERE marker.bucket_id = $1
                     AND marker.key COLLATE ""C"" = $5
                     AND marker.id = $6
               ),
               TRUE
           )
       )
), ranked AS (
    SELECT
        filtered.*,
        row_number() OVER (
            PARTITION BY filtered.result_key COLLATE ""C""
            ORDER BY filtered.created_at, filtered.id COLLATE ""C""
        ) AS prefix_rank
    FROM filtered
)
SELECT ranked.result_key, ranked.id, ranked.created_at
FROM ranked
WHERE NOT ranked.is_common_prefix OR ranked.prefix_rank = 1
ORDER BY ranked.result_key COLLATE ""C"", ranked.created_at, ranked.id COLLATE ""C""
LIMIT $4;
$function$
"
storage,list_objects_with_delimiter,"_bucket_id text, prefix_param text, delimiter_param text, max_keys integer, start_after text, next_token text, sort_order text, noncurrent_versions text, delete_markers text, next_token_archived_at timestamp with time zone, next_token_version text","TABLE(name text, id uuid, metadata jsonb, updated_at timestamp with time zone, created_at timestamp with time zone, last_accessed_at timestamp with time zone, version text, archived_at timestamp with time zone, is_delete_marker boolean, is_versioned boolean)",false,false,plpgsql,"CREATE OR REPLACE FUNCTION storage.list_objects_with_delimiter(_bucket_id text, prefix_param text, delimiter_param text, max_keys integer DEFAULT 100, start_after text DEFAULT ''::text, next_token text DEFAULT ''::text, sort_order text DEFAULT 'asc'::text, noncurrent_versions text DEFAULT 'exclude'::text, delete_markers text DEFAULT 'exclude'::text, next_token_archived_at timestamp with time zone DEFAULT NULL::timestamp with time zone, next_token_version text DEFAULT ''::text)
 RETURNS TABLE(name text, id uuid, metadata jsonb, updated_at timestamp with time zone, created_at timestamp with time zone, last_accessed_at timestamp with time zone, version text, archived_at timestamp with time zone, is_delete_marker boolean, is_versioned boolean)
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    v_peek_name TEXT;
    v_current RECORD;
    v_common_prefix TEXT;

    -- Configuration
    v_is_asc BOOLEAN;
    v_prefix TEXT;
    v_start TEXT;
    v_start_relative TEXT;
    v_upper_bound TEXT;
    v_file_batch_size INT;
    v_version_filter TEXT;

    -- true when noncurrent_versions can return >1 row per name; keeps them
    -- ordered most-recent-first and lets pagination resume mid-key
    v_multi_row BOOLEAN;
    v_name_order TEXT;
    v_exact_range_predicate TEXT;
    v_strict_range_predicate TEXT;
    v_inclusive_range_predicate TEXT;

    -- Seek state for the current name. archived_at is normalized to JavaScript's
    -- millisecond precision and version breaks ties within the same millisecond.
    -- Current rows use 'infinity'; NULL means no tiebreak has been established.
    v_next_seek TEXT;
    v_next_seek_at TIMESTAMPTZ;
    v_next_seek_version TEXT;
    v_next_seek_strict BOOLEAN := false;
    v_cursor_is_folder BOOLEAN;
    v_count INT := 0;
    v_previous_seek TEXT;
    v_previous_seek_at TIMESTAMPTZ;
    v_previous_seek_version TEXT;
    v_previous_count INT;

    -- Dynamic SQL for batch query only
    v_batch_query TEXT;
    v_batch_query_strict TEXT;
    v_delete_marker_peek_query TEXT;
    v_delete_marker_peek_query_strict TEXT;

BEGIN
    -- ========================================================================
    -- INITIALIZATION
    -- ========================================================================
    v_is_asc := lower(coalesce(sort_order, 'asc')) = 'asc';
    v_prefix := coalesce(prefix_param, '');
    v_start := CASE WHEN coalesce(next_token, '') <> '' THEN next_token ELSE coalesce(start_after, '') END;
    v_file_batch_size := LEAST(GREATEST(max_keys * 2, 100), 1000);
    v_next_seek_at := NULL;
    v_next_seek_version := '';

    -- COALESCE first: NULL NOT IN (...) evaluates to NULL (not TRUE), so a
    -- bare NOT IN check silently leaves an explicit NULL argument unreset.
    noncurrent_versions := COALESCE(noncurrent_versions, 'exclude');
    delete_markers := COALESCE(delete_markers, 'exclude');
    IF noncurrent_versions NOT IN ('exclude', 'only', 'include') THEN
        noncurrent_versions := 'exclude';
    END IF;
    IF delete_markers NOT IN ('exclude', 'only', 'include') THEN
        delete_markers := 'exclude';
    END IF;

    v_multi_row := noncurrent_versions IN ('only', 'include');
    v_name_order := CASE WHEN v_is_asc THEN 'ASC' ELSE 'DESC' END;

    v_version_filter := '';
    IF noncurrent_versions = 'exclude' THEN
        v_version_filter := v_version_filter || ' AND o.archived_at IS NULL';
    ELSIF noncurrent_versions = 'only' THEN
        v_version_filter := v_version_filter || ' AND o.archived_at IS NOT NULL';
    END IF;
    IF delete_markers = 'exclude' THEN
        v_version_filter := v_version_filter || ' AND NOT o.is_delete_marker';
    ELSIF delete_markers = 'only' THEN
        v_version_filter := v_version_filter || ' AND o.is_delete_marker';
    END IF;

    -- Calculate upper bound for prefix filtering (bytewise, using COLLATE ""C"")
    IF v_prefix = '' THEN
        v_upper_bound := NULL;
    ELSE
        v_upper_bound := left(v_prefix, -1) || chr(ascii(right(v_prefix, 1)) + 1);
    END IF;

    -- Keep caller-provided cursors inside the requested prefix range.
    IF v_start <> '' AND v_upper_bound IS NOT NULL THEN
        IF v_is_asc THEN
            IF v_start COLLATE ""C"" < v_prefix COLLATE ""C"" THEN
                v_start := '';
            ELSIF v_start COLLATE ""C"" >= v_upper_bound COLLATE ""C"" THEN
                RETURN;
            END IF;
        ELSE
            IF v_start COLLATE ""C"" < v_prefix COLLATE ""C"" THEN
                RETURN;
            ELSIF v_start COLLATE ""C"" >= v_upper_bound COLLATE ""C"" THEN
                v_start := '';
            END IF;
        END IF;
    END IF;

    v_start_relative := substring(v_start FROM length(v_prefix) + 1);

    -- Direction affects only the indexed name range and its ordering. Cursor
    -- state transitions and within-key version ordering stay shared.
    IF v_is_asc THEN
        v_exact_range_predicate := 'TRUE';
        v_strict_range_predicate := 'o.name COLLATE ""C"" > $2';
        v_inclusive_range_predicate := 'o.name COLLATE ""C"" >= $2';
        IF v_upper_bound IS NOT NULL THEN
            v_exact_range_predicate := 'o.name COLLATE ""C"" < $3';
            v_strict_range_predicate := v_strict_range_predicate || ' AND o.name COLLATE ""C"" < $3';
            v_inclusive_range_predicate := v_inclusive_range_predicate || ' AND o.name COLLATE ""C"" < $3';
        END IF;
    ELSE
        v_exact_range_predicate := 'TRUE';
        v_strict_range_predicate := 'o.name COLLATE ""C"" < $2';
        v_inclusive_range_predicate := 'o.name COLLATE ""C"" < $2';
        IF v_prefix <> '' THEN
            v_exact_range_predicate := 'o.name COLLATE ""C"" >= $3';
            v_strict_range_predicate := v_strict_range_predicate || ' AND o.name COLLATE ""C"" >= $3';
            v_inclusive_range_predicate := v_inclusive_range_predicate || ' AND o.name COLLATE ""C"" >= $3';
        END IF;
    END IF;

    -- Build batch query (dynamic SQL - called infrequently, amortized over many rows)
    -- The multi-row order matches the externally serialized cursor exactly:
    -- archived_at at millisecond precision, then version as the final tiebreak.
    --
    -- When v_multi_row, the seek is a keyset tuple comparison (""name > $2 OR
    -- (name = $2 AND tiebreak)"") - Postgres won't split that OR into indexable
    -- form (confirmed even with fully literal values), so as one WHERE clause
    -- it forces a full bucket scan filtered row-by-row. Splitting it into two
    -- independently-indexable branches (exact name match with the tiebreak
    -- filter, vs. strictly-past names) combined with UNION ALL lets each
    -- branch keep name as a real index condition; the outer ORDER BY/LIMIT
    -- re-merges them into the same page the single query used to produce.
    IF v_multi_row THEN
        v_batch_query := format(
            $sql$
            SELECT *
            FROM (
                (
                    SELECT o.name, o.id, o.updated_at, o.created_at,
                           o.last_accessed_at, o.metadata, o.version,
                           o.archived_at, o.is_delete_marker, o.is_versioned
                    FROM storage.objects o
                    WHERE o.bucket_id = $1
                      AND o.name COLLATE ""C"" = $2
                      AND %s
                      AND NOT $7::boolean
                      AND (
                          $5::timestamptz IS NULL
                          OR COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) < $5
                          OR (
                              COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) = $5
                              AND COALESCE(o.version, '') > $6
                          )
                      )
                      %s
                    ORDER BY
                        COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) DESC,
                        COALESCE(o.version, '') ASC
                    LIMIT $4
                )
                UNION ALL
                (
                    SELECT o.name, o.id, o.updated_at, o.created_at,
                           o.last_accessed_at, o.metadata, o.version,
                           o.archived_at, o.is_delete_marker, o.is_versioned
                    FROM storage.objects o
                    WHERE o.bucket_id = $1
                      AND %s
                      %s
                    ORDER BY
                        o.name COLLATE ""C"" %s,
                        COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) DESC,
                        COALESCE(o.version, '') ASC
                    LIMIT $4
                )
            ) sub
            ORDER BY
                sub.name COLLATE ""C"" %s,
                COALESCE(date_trunc('milliseconds', sub.archived_at), 'infinity'::timestamptz) DESC,
                COALESCE(sub.version, '') ASC
            LIMIT $4
            $sql$,
            v_exact_range_predicate,
            v_version_filter,
            v_strict_range_predicate,
            v_version_filter,
            v_name_order,
            v_name_order
        );
    ELSE
        v_batch_query := format(
            $sql$
            SELECT o.name, o.id, o.updated_at, o.created_at,
                   o.last_accessed_at, o.metadata, o.version,
                   o.archived_at, o.is_delete_marker, o.is_versioned
            FROM storage.objects o
            WHERE o.bucket_id = $1
              AND %s
              %s
            ORDER BY o.name COLLATE ""C"" %s, o.archived_at DESC
            LIMIT $4
            $sql$,
            v_inclusive_range_predicate,
            v_version_filter,
            v_name_order
        );

        -- Strict counterpart of the query above: used once the single-row
        -- ASC batch advance (below) has left v_next_seek pointing at the
        -- last row already emitted, so an inclusive predicate would
        -- re-match it forever. Only single-row mode ever sets strict mode,
        -- so this variant is never needed when v_multi_row.
        v_batch_query_strict := format(
            $sql$
            SELECT o.name, o.id, o.updated_at, o.created_at,
                   o.last_accessed_at, o.metadata, o.version,
                   o.archived_at, o.is_delete_marker, o.is_versioned
            FROM storage.objects o
            WHERE o.bucket_id = $1
              AND %s
              %s
            ORDER BY o.name COLLATE ""C"" %s, o.archived_at DESC
            LIMIT $4
            $sql$,
            v_strict_range_predicate,
            v_version_filter,
            v_name_order
        );
    END IF;

    -- The static peek predicates cannot use the partial delete-marker index
    -- once PL/pgSQL switches to a generic plan because whether
    -- is_delete_marker is required remains parameter-dependent. Reuse the
    -- already-specialized batch query with a one-row limit for this sparse
    -- filter so the plan sees a literal `o.is_delete_marker` predicate.
    IF delete_markers = 'only' THEN
        v_delete_marker_peek_query :=
            'SELECT marker_page.name FROM (' || v_batch_query || ') marker_page LIMIT 1';
        IF NOT v_multi_row THEN
            v_delete_marker_peek_query_strict :=
                'SELECT marker_page.name FROM (' || v_batch_query_strict || ') marker_page LIMIT 1';
        END IF;
    END IF;

    -- ========================================================================
    -- SEEK INITIALIZATION: Determine starting position
    -- ========================================================================
    IF v_start = '' THEN
        IF v_is_asc THEN
            v_next_seek := v_prefix;
        ELSE
            -- DESC without cursor performs one specialized initial seek so
            -- partial current-version and delete-marker indexes remain available.
            EXECUTE format(
                'SELECT o.name FROM storage.objects o WHERE o.bucket_id = $1%s%s ORDER BY o.name COLLATE ""C"" DESC LIMIT 1',
                CASE WHEN v_upper_bound IS NOT NULL
                    THEN ' AND o.name COLLATE ""C"" >= $2 AND o.name COLLATE ""C"" < $3'
                    ELSE ''
                END,
                v_version_filter
            )
            INTO v_next_seek
            USING _bucket_id, v_prefix, v_upper_bound;

            IF v_next_seek IS NOT NULL THEN
                v_next_seek := v_next_seek || delimiter_param;
            ELSE
                RETURN;
            END IF;
        END IF;
    ELSE
        -- Folder continuation tokens retain their trailing delimiter. A
        -- delimiter-less startAfter is always a literal key boundary.
        v_cursor_is_folder := delimiter_param <> ''
            AND v_start_relative <> ''
            AND right(v_start_relative, length(delimiter_param)) = delimiter_param;

        IF v_cursor_is_folder THEN
            v_next_seek := CASE
                WHEN right(v_start, length(delimiter_param)) = delimiter_param
                    THEN v_start
                ELSE v_start || delimiter_param
            END;
            IF v_is_asc THEN
                v_next_seek := left(v_next_seek, -1)
                    || chr(ascii(right(v_next_seek, 1)) + 1);
            END IF;
            v_next_seek_strict := NOT v_is_asc;
        ELSE
            -- leaf object: when v_multi_row, stay on v_start with the
            -- caller-supplied tiebreak so a page boundary mid-key resumes
            -- that key's remaining rows instead of skipping them. Truncate
            -- to milliseconds like every other v_next_seek_at assignment -
            -- harmless today since object.ts's cursor always round-trips
            -- through JS Date first, but this shouldn't rely on that.
            IF v_multi_row THEN
                v_next_seek := v_start;
                v_next_seek_at := date_trunc('milliseconds', next_token_archived_at);
                v_next_seek_version := coalesce(next_token_version, '');
                v_next_seek_strict := coalesce(next_token, '') = '';
            ELSIF v_is_asc THEN
                v_next_seek := v_start;
                v_next_seek_strict := true;
            ELSE
                v_next_seek := v_start;
            END IF;
        END IF;
    END IF;

    -- ========================================================================
    -- MAIN LOOP: Hybrid peek-then-batch algorithm
    -- Uses STATIC SQL for peek (hot path) and DYNAMIC SQL for batch
    -- ========================================================================
    LOOP
        EXIT WHEN v_count >= max_keys;

        v_previous_seek := v_next_seek;
        v_previous_seek_at := v_next_seek_at;
        v_previous_seek_version := v_next_seek_version;
        v_previous_count := v_count;

        -- STEP 1: PEEK using STATIC SQL (plan cached, very fast)
        -- v_multi_row is branched here (rather than folded into the WHERE
        -- clause as a bound parameter) so each concrete query keeps an
        -- unconditional seek predicate - once PL/pgSQL switches to its
        -- cached generic plan (after 5 calls), a parameter-gated
        -- ""(NOT v_multi_row AND name >= $x) OR (v_multi_row AND ...)""
        -- predicate stops the planner from using name as an index
        -- condition at all, degrading every subsequent peek to a full
        -- index scan filtered row-by-row instead of a bounded range scan.
        -- v_multi_row's seek predicate is a keyset tuple comparison
        -- (""name > x OR (name = x AND tiebreak)"") - Postgres does not
        -- split this OR into indexable form even with fully literal
        -- values, so it falls back to a full scan filtered row-by-row.
        -- Splitting it into two independently-indexable branches (exact
        -- name match with the tiebreak filter, vs. strictly-past name)
        -- combined with UNION ALL lets each branch keep name as a real
        -- index condition; the outer ORDER BY/LIMIT picks whichever of
        -- the (at most 2) rows sorts first.
        IF delete_markers = 'only' THEN
            EXECUTE CASE WHEN v_next_seek_strict AND NOT v_multi_row
                THEN v_delete_marker_peek_query_strict
                ELSE v_delete_marker_peek_query
            END
                INTO v_peek_name
                USING _bucket_id, v_next_seek,
                    CASE WHEN v_is_asc THEN COALESCE(v_upper_bound, v_prefix) ELSE v_prefix END,
                    1, v_next_seek_at, v_next_seek_version, v_next_seek_strict;
        ELSIF v_multi_row THEN
            IF v_is_asc THEN
                IF v_upper_bound IS NOT NULL THEN
                    SELECT sub.name INTO v_peek_name FROM (
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE ""C"" = v_next_seek
                           AND o.name COLLATE ""C"" < v_upper_bound
                           AND NOT v_next_seek_strict
                           AND (v_next_seek_at IS NULL
                                OR COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) < v_next_seek_at
                                OR (COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) = v_next_seek_at
                                    AND COALESCE(o.version, '') > v_next_seek_version))
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) DESC, COALESCE(o.version, '') ASC LIMIT 1)
                        UNION ALL
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE ""C"" > v_next_seek AND o.name COLLATE ""C"" < v_upper_bound
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY o.name COLLATE ""C"" ASC LIMIT 1)
                    ) sub ORDER BY sub.name COLLATE ""C"" ASC LIMIT 1;
                ELSE
                    SELECT sub.name INTO v_peek_name FROM (
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE ""C"" = v_next_seek
                           AND NOT v_next_seek_strict
                           AND (v_next_seek_at IS NULL
                                OR COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) < v_next_seek_at
                                OR (COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) = v_next_seek_at
                                    AND COALESCE(o.version, '') > v_next_seek_version))
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) DESC, COALESCE(o.version, '') ASC LIMIT 1)
                        UNION ALL
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE ""C"" > v_next_seek
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY o.name COLLATE ""C"" ASC LIMIT 1)
                    ) sub ORDER BY sub.name COLLATE ""C"" ASC LIMIT 1;
                END IF;
            ELSE
                IF v_upper_bound IS NOT NULL THEN
                    SELECT sub.name INTO v_peek_name FROM (
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE ""C"" = v_next_seek
                           AND o.name COLLATE ""C"" >= v_prefix
                           AND NOT v_next_seek_strict
                           AND (v_next_seek_at IS NULL
                                OR COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) < v_next_seek_at
                                OR (COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) = v_next_seek_at
                                    AND COALESCE(o.version, '') > v_next_seek_version))
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) DESC, COALESCE(o.version, '') ASC LIMIT 1)
                        UNION ALL
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE ""C"" < v_next_seek AND o.name COLLATE ""C"" >= v_prefix
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY o.name COLLATE ""C"" DESC LIMIT 1)
                    ) sub ORDER BY sub.name COLLATE ""C"" DESC LIMIT 1;
                ELSE
                    SELECT sub.name INTO v_peek_name FROM (
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE ""C"" = v_next_seek
                           AND NOT v_next_seek_strict
                           AND (v_next_seek_at IS NULL
                                OR COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) < v_next_seek_at
                                OR (COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) = v_next_seek_at
                                    AND COALESCE(o.version, '') > v_next_seek_version))
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) DESC, COALESCE(o.version, '') ASC LIMIT 1)
                        UNION ALL
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE ""C"" < v_next_seek
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY o.name COLLATE ""C"" DESC LIMIT 1)
                    ) sub ORDER BY sub.name COLLATE ""C"" DESC LIMIT 1;
                END IF;
            END IF;
        ELSE
            -- Single-row mode is always noncurrent_versions='exclude'. Keep
            -- this predicate literal so generic plans use the current index.
            IF v_is_asc THEN
                IF v_next_seek_strict AND v_upper_bound IS NOT NULL THEN
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = _bucket_id
                      AND o.name COLLATE ""C"" > v_next_seek
                      AND o.name COLLATE ""C"" < v_upper_bound
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                      AND (delete_markers != 'only' OR o.is_delete_marker)
                    ORDER BY o.name COLLATE ""C"" ASC LIMIT 1;
                ELSIF v_next_seek_strict THEN
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = _bucket_id
                      AND o.name COLLATE ""C"" > v_next_seek
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                      AND (delete_markers != 'only' OR o.is_delete_marker)
                    ORDER BY o.name COLLATE ""C"" ASC LIMIT 1;
                ELSIF v_upper_bound IS NOT NULL THEN
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = _bucket_id
                      AND o.name COLLATE ""C"" >= v_next_seek
                      AND o.name COLLATE ""C"" < v_upper_bound
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                      AND (delete_markers != 'only' OR o.is_delete_marker)
                    ORDER BY o.name COLLATE ""C"" ASC LIMIT 1;
                ELSE
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = _bucket_id
                      AND o.name COLLATE ""C"" >= v_next_seek
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                      AND (delete_markers != 'only' OR o.is_delete_marker)
                    ORDER BY o.name COLLATE ""C"" ASC LIMIT 1;
                END IF;
            ELSE
                IF v_upper_bound IS NOT NULL THEN
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = _bucket_id
                      AND o.name COLLATE ""C"" < v_next_seek
                      AND o.name COLLATE ""C"" >= v_prefix
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                      AND (delete_markers != 'only' OR o.is_delete_marker)
                    ORDER BY o.name COLLATE ""C"" DESC LIMIT 1;
                ELSE
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = _bucket_id
                      AND o.name COLLATE ""C"" < v_next_seek
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                      AND (delete_markers != 'only' OR o.is_delete_marker)
                    ORDER BY o.name COLLATE ""C"" DESC LIMIT 1;
                END IF;
            END IF;
        END IF;

        EXIT WHEN v_peek_name IS NULL;

        -- STEP 2: Check if this is a FOLDER or FILE
        v_common_prefix := storage.get_common_prefix(v_peek_name, v_prefix, delimiter_param);

        IF v_common_prefix IS NOT NULL THEN
            -- FOLDER: Emit and skip to next folder (no heap access needed)
            name := v_common_prefix;
            id := NULL;
            updated_at := NULL;
            created_at := NULL;
            last_accessed_at := NULL;
            metadata := NULL;
            version := NULL;
            archived_at := NULL;
            is_delete_marker := NULL;
            is_versioned := NULL;
            RETURN NEXT;
            v_count := v_count + 1;

            -- Advance seek past the folder range
            IF v_is_asc THEN
                v_next_seek := left(v_common_prefix, -1)
                    || chr(ascii(right(v_common_prefix, 1)) + 1);
            ELSE
                v_next_seek := v_common_prefix;
            END IF;
            v_next_seek_at := NULL;
            v_next_seek_version := '';
            v_next_seek_strict := NOT v_is_asc;
        ELSE
            -- FILE: Batch fetch using DYNAMIC SQL (overhead amortized over many rows)
            -- For ASC: upper_bound is the exclusive upper limit (< condition)
            -- For DESC: prefix is the inclusive lower limit (>= condition)
            FOR v_current IN EXECUTE CASE WHEN v_next_seek_strict AND NOT v_multi_row THEN v_batch_query_strict ELSE v_batch_query END
                USING _bucket_id, v_next_seek,
                CASE WHEN v_is_asc THEN COALESCE(v_upper_bound, v_prefix) ELSE v_prefix END, v_file_batch_size, v_next_seek_at, v_next_seek_version,
                v_next_seek_strict
            LOOP
                v_common_prefix := storage.get_common_prefix(v_current.name, v_prefix, delimiter_param);

                IF v_common_prefix IS NOT NULL THEN
                    -- Hit a folder: exit batch, let peek handle it. Reset
                    -- strict mode too it may have been set by an earlier
                    -- row in this same batch (see the single-row ASC advance
                    -- below), and v_next_seek here is the folder-triggering
                    -- row's own name, which the next peek must find inclusively.
                    v_next_seek := CASE
                        WHEN v_is_asc THEN v_current.name
                        ELSE v_current.name || delimiter_param
                    END;
                    v_next_seek_at := NULL;
                    v_next_seek_version := '';
                    v_next_seek_strict := false;
                    EXIT;
                END IF;

                -- Emit file
                name := v_current.name;
                id := v_current.id;
                updated_at := v_current.updated_at;
                created_at := v_current.created_at;
                last_accessed_at := v_current.last_accessed_at;
                metadata := v_current.metadata;
                version := v_current.version;
                archived_at := v_current.archived_at;
                is_delete_marker := v_current.is_delete_marker;
                is_versioned := v_current.is_versioned;
                RETURN NEXT;
                v_count := v_count + 1;

                -- when v_multi_row, stay on this name and record its
                -- archived_at as the new tiebreak so remaining rows for the
                -- same key are picked up before moving to the next name
                IF v_multi_row THEN
                    v_next_seek := v_current.name;
                    v_next_seek_at := COALESCE(date_trunc('milliseconds', v_current.archived_at), 'infinity'::timestamptz);
                    v_next_seek_version := COALESCE(v_current.version, '');
                    v_next_seek_strict := false;
                ELSIF v_is_asc THEN
                    -- Appending the delimiter as a fake lexical successor
                    -- would skip a real key like `name || '!'` (or any
                    -- character sorting below the delimiter), which sorts
                    -- between `name` and `name || delimiter`. Track the real
                    -- name and mark the next comparison strict instead.
                    v_next_seek := v_current.name;
                    v_next_seek_strict := true;
                ELSE
                    v_next_seek := v_current.name;
                END IF;

                EXIT WHEN v_count >= max_keys;
            END LOOP;
        END IF;

        IF v_count = v_previous_count
           AND v_next_seek IS NOT DISTINCT FROM v_previous_seek
           AND v_next_seek_at IS NOT DISTINCT FROM v_previous_seek_at
           AND v_next_seek_version IS NOT DISTINCT FROM v_previous_seek_version THEN
            RAISE EXCEPTION 'storage.list_objects_with_delimiter made no progress at seek (%, %, %)',
                v_next_seek, v_next_seek_at, v_next_seek_version;
        END IF;
    END LOOP;
END;
$function$
"
storage,operation,,text,false,false,plpgsql,"CREATE OR REPLACE FUNCTION storage.operation()
 RETURNS text
 LANGUAGE plpgsql
 STABLE
AS $function$
BEGIN
    RETURN current_setting('storage.operation', true);
END;
$function$
"

table_schema,table_name,trigger_name,event_manipulation,action_timing,action_statement,action_orientation,action_condition
auth,users,on_auth_user_created,INSERT,AFTER,EXECUTE FUNCTION handle_new_user(),ROW,null
public,comments,comments_set_updated_at,UPDATE,BEFORE,EXECUTE FUNCTION set_updated_at(),ROW,null
public,organizations,organizations_set_updated_at,UPDATE,BEFORE,EXECUTE FUNCTION set_updated_at(),ROW,null
public,posts,posts_set_updated_at,UPDATE,BEFORE,EXECUTE FUNCTION set_updated_at(),ROW,null
public,profiles,profiles_set_updated_at,UPDATE,BEFORE,EXECUTE FUNCTION set_updated_at(),ROW,null
public,rooms,rooms_set_updated_at,UPDATE,BEFORE,EXECUTE FUNCTION set_updated_at(),ROW,null
realtime,subscription,tr_check_filters,INSERT,BEFORE,EXECUTE FUNCTION realtime.subscription_check_filters(),ROW,null
realtime,subscription,tr_check_filters,UPDATE,BEFORE,EXECUTE FUNCTION realtime.subscription_check_filters(),ROW,null
storage,buckets,enforce_bucket_name_length_trigger,UPDATE,BEFORE,EXECUTE FUNCTION storage.enforce_bucket_name_length(),ROW,null
storage,buckets,enforce_bucket_name_length_trigger,INSERT,BEFORE,EXECUTE FUNCTION storage.enforce_bucket_name_length(),ROW,null
storage,buckets,protect_bucket_control_insert,INSERT,BEFORE,EXECUTE FUNCTION storage.protect_bucket_control_columns('service_role'),ROW,null
storage,buckets,protect_bucket_control_update,UPDATE,BEFORE,EXECUTE FUNCTION storage.protect_bucket_control_columns(),ROW,null
storage,buckets,protect_bucket_control_update_role,UPDATE,AFTER,EXECUTE FUNCTION storage.enforce_bucket_lifecycle_service_role('service_role'),ROW,null
storage,buckets,protect_buckets_delete,DELETE,BEFORE,EXECUTE FUNCTION storage.protect_delete(),STATEMENT,null
storage,objects,protect_objects_delete,DELETE,BEFORE,EXECUTE FUNCTION storage.protect_delete(),STATEMENT,null
storage,objects,update_objects_updated_at,UPDATE,BEFORE,EXECUTE FUNCTION storage.update_updated_at_column(),ROW,null

schema_name,table_name,trigger_name,trigger_definition
auth,users,on_auth_user_created,CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user()
public,comments,comments_set_updated_at,CREATE TRIGGER comments_set_updated_at BEFORE UPDATE ON public.comments FOR EACH ROW EXECUTE FUNCTION set_updated_at()
public,organizations,organizations_set_updated_at,CREATE TRIGGER organizations_set_updated_at BEFORE UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION set_updated_at()
public,posts,posts_set_updated_at,CREATE TRIGGER posts_set_updated_at BEFORE UPDATE ON public.posts FOR EACH ROW EXECUTE FUNCTION set_updated_at()
public,profiles,profiles_set_updated_at,CREATE TRIGGER profiles_set_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at()
public,rooms,rooms_set_updated_at,CREATE TRIGGER rooms_set_updated_at BEFORE UPDATE ON public.rooms FOR EACH ROW EXECUTE FUNCTION set_updated_at()
realtime,subscription,tr_check_filters,CREATE TRIGGER tr_check_filters BEFORE INSERT OR UPDATE ON realtime.subscription FOR EACH ROW EXECUTE FUNCTION realtime.subscription_check_filters()
storage,buckets,enforce_bucket_name_length_trigger,CREATE TRIGGER enforce_bucket_name_length_trigger BEFORE INSERT OR UPDATE OF name ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.enforce_bucket_name_length()
storage,buckets,protect_bucket_control_insert,CREATE TRIGGER protect_bucket_control_insert BEFORE INSERT ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.protect_bucket_control_columns('service_role')
storage,buckets,protect_bucket_control_update,"CREATE TRIGGER protect_bucket_control_update BEFORE UPDATE OF lifecycle_configuration, lifecycle_configuration_generation ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.protect_bucket_control_columns()"
storage,buckets,protect_bucket_control_update_role,"CREATE TRIGGER protect_bucket_control_update_role AFTER UPDATE OF lifecycle_configuration, lifecycle_configuration_generation ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.enforce_bucket_lifecycle_service_role('service_role')"
storage,buckets,protect_buckets_delete,CREATE TRIGGER protect_buckets_delete BEFORE DELETE ON storage.buckets FOR EACH STATEMENT EXECUTE FUNCTION storage.protect_delete()
storage,objects,protect_objects_delete,CREATE TRIGGER protect_objects_delete BEFORE DELETE ON storage.objects FOR EACH STATEMENT EXECUTE FUNCTION storage.protect_delete()
storage,objects,update_objects_updated_at,CREATE TRIGGER update_objects_updated_at BEFORE UPDATE ON storage.objects FOR EACH ROW EXECUTE FUNCTION storage.update_updated_at_column()

table_schema,table_name,view_definition
extensions,pg_stat_statements," SELECT userid,
    dbid,
    toplevel,
    queryid,
    query,
    plans,
    total_plan_time,
    min_plan_time,
    max_plan_time,
    mean_plan_time,
    stddev_plan_time,
    calls,
    total_exec_time,
    min_exec_time,
    max_exec_time,
    mean_exec_time,
    stddev_exec_time,
    rows,
    shared_blks_hit,
    shared_blks_read,
    shared_blks_dirtied,
    shared_blks_written,
    local_blks_hit,
    local_blks_read,
    local_blks_dirtied,
    local_blks_written,
    temp_blks_read,
    temp_blks_written,
    shared_blk_read_time,
    shared_blk_write_time,
    local_blk_read_time,
    local_blk_write_time,
    temp_blk_read_time,
    temp_blk_write_time,
    wal_records,
    wal_fpi,
    wal_bytes,
    jit_functions,
    jit_generation_time,
    jit_inlining_count,
    jit_inlining_time,
    jit_optimization_count,
    jit_optimization_time,
    jit_emission_count,
    jit_emission_time,
    jit_deform_count,
    jit_deform_time,
    stats_since,
    minmax_stats_since
   FROM pg_stat_statements(true) pg_stat_statements(userid, dbid, toplevel, queryid, query, plans, total_plan_time, min_plan_time, max_plan_time, mean_plan_time, stddev_plan_time, calls, total_exec_time, min_exec_time, max_exec_time, mean_exec_time, stddev_exec_time, rows, shared_blks_hit, shared_blks_read, shared_blks_dirtied, shared_blks_written, local_blks_hit, local_blks_read, local_blks_dirtied, local_blks_written, temp_blks_read, temp_blks_written, shared_blk_read_time, shared_blk_write_time, local_blk_read_time, local_blk_write_time, temp_blk_read_time, temp_blk_write_time, wal_records, wal_fpi, wal_bytes, jit_functions, jit_generation_time, jit_inlining_count, jit_inlining_time, jit_optimization_count, jit_optimization_time, jit_emission_count, jit_emission_time, jit_deform_count, jit_deform_time, stats_since, minmax_stats_since);"
extensions,pg_stat_statements_info," SELECT dealloc,
    stats_reset
   FROM pg_stat_statements_info() pg_stat_statements_info(dealloc, stats_reset);"
vault,decrypted_secrets,null

sequence_schema,sequence_name,data_type,start_value,minimum_value,maximum_value,increment,cycle_option
auth,refresh_tokens_id_seq,bigint,1,1,9223372036854775807,1,NO
public,levels_id_seq,smallint,1,1,32767,1,NO

schema_name,table_name,estimated_row_count
auth,audit_log_entries,-1
auth,custom_oauth_providers,-1
auth,flow_state,-1
auth,identities,-1
auth,instances,-1
auth,mfa_amr_claims,-1
auth,mfa_challenges,-1
auth,mfa_factors,-1
auth,mfa_recovery_code_sets,-1
auth,mfa_recovery_codes,-1
auth,oauth_authorizations,-1
auth,oauth_client_states,-1
auth,oauth_clients,-1
auth,oauth_consents,-1
auth,one_time_tokens,-1
auth,refresh_tokens,-1
auth,saml_providers,-1
auth,saml_relay_states,-1
auth,schema_migrations,82
auth,scim_tokens,-1
auth,scim_users,-1
auth,sessions,-1
auth,sso_domains,-1
auth,sso_providers,-1
auth,users,-1
auth,webauthn_challenges,-1
auth,webauthn_credentials,-1
public,comments,-1
public,conversation_goals,-1
public,interest_categories,-1
public,interests,149
public,levels,-1
public,moderation_actions,-1
public,notifications,-1
public,organization_interests,-1
public,organization_members,-1
public,organizations,-1
public,post_media,-1
public,post_reactions,-1
public,post_shares,-1
public,posts,-1
public,private_chat_members,-1
public,private_chats,-1
public,private_messages,-1
public,profiles,1
public,reports,-1
public,room_activity,-1
public,room_call_requests,-1
public,room_categories,-1
public,room_follows,-1
public,room_interests,356
public,room_members,-1
public,room_messages,-1
public,rooms,-1
public,system_settings,-1
public,user_blocks,-1
public,user_conversation_goals,-1
public,user_follows,-1
public,user_interests,-1
public,user_levels,-1
public,user_restrictions,-1
public,xp_transactions,-1
realtime,messages,-1
realtime,messages_2026_09_30,-1
realtime,messages_2026_10_01,-1
realtime,messages_2026_10_02,-1
realtime,messages_2026_10_03,-1
realtime,messages_2026_10_04,-1
realtime,messages_2026_10_05,-1
realtime,messages_2026_10_06,-1
realtime,schema_migrations,86
realtime,subscription,-1
storage,buckets,-1
storage,buckets_analytics,-1
storage,buckets_vectors,-1
storage,migrations,73
storage,objects,-1
storage,s3_multipart_uploads,-1
storage,s3_multipart_uploads_parts,-1
storage,vector_indexes,-1
vault,secrets,-1

schema_name,table_name,total_size,table_size,indexes_size
auth,users,216 kB,8192 bytes,200 kB
storage,objects,176 kB,24 kB,120 kB
public,interests,168 kB,32 kB,96 kB
auth,refresh_tokens,128 kB,8192 bytes,112 kB
auth,one_time_tokens,112 kB,8192 bytes,96 kB
public,room_interests,104 kB,24 kB,56 kB
public,user_follows,104 kB,8192 bytes,96 kB
realtime,subscription,104 kB,24 kB,48 kB
public,rooms,96 kB,8192 bytes,80 kB
auth,sessions,96 kB,8192 bytes,80 kB
auth,scim_users,88 kB,0 bytes,80 kB
auth,identities,80 kB,8192 bytes,64 kB
public,posts,80 kB,8192 bytes,64 kB
public,room_members,72 kB,8192 bytes,64 kB
public,levels,64 kB,8192 bytes,48 kB
public,organizations,64 kB,8192 bytes,48 kB
public,profiles,64 kB,8192 bytes,48 kB
public,interest_categories,64 kB,8192 bytes,48 kB
public,room_messages,64 kB,8192 bytes,48 kB
auth,custom_oauth_providers,56 kB,0 bytes,48 kB
public,user_interests,56 kB,8192 bytes,48 kB
auth,mfa_factors,56 kB,0 bytes,48 kB
public,conversation_goals,48 kB,8192 bytes,32 kB
public,private_chat_members,48 kB,8192 bytes,32 kB
auth,mfa_amr_claims,48 kB,8192 bytes,32 kB
public,room_categories,48 kB,8192 bytes,32 kB
public,comments,48 kB,8192 bytes,32 kB
auth,scim_tokens,48 kB,0 bytes,40 kB
public,post_media,48 kB,8192 bytes,32 kB
auth,oauth_consents,48 kB,0 bytes,40 kB
storage,buckets,48 kB,8192 bytes,32 kB
auth,oauth_authorizations,40 kB,0 bytes,32 kB
auth,flow_state,40 kB,0 bytes,32 kB
storage,migrations,40 kB,8192 bytes,32 kB
auth,saml_relay_states,40 kB,0 bytes,32 kB
auth,webauthn_challenges,32 kB,0 bytes,24 kB
public,moderation_actions,32 kB,0 bytes,24 kB
auth,saml_providers,32 kB,0 bytes,24 kB
public,system_settings,32 kB,8192 bytes,16 kB
auth,sso_providers,32 kB,0 bytes,24 kB
public,private_chats,32 kB,8192 bytes,16 kB
public,reports,32 kB,0 bytes,24 kB
auth,sso_domains,32 kB,0 bytes,24 kB
auth,webauthn_credentials,32 kB,0 bytes,24 kB
public,room_call_requests,32 kB,0 bytes,24 kB
public,post_reactions,32 kB,8192 bytes,16 kB
realtime,messages_2026_10_05,24 kB,0 bytes,16 kB
auth,oauth_clients,24 kB,0 bytes,16 kB
public,private_messages,24 kB,0 bytes,16 kB
auth,oauth_client_states,24 kB,0 bytes,16 kB
realtime,schema_migrations,24 kB,8192 bytes,16 kB
public,post_shares,24 kB,0 bytes,24 kB
realtime,messages_2026_10_03,24 kB,0 bytes,16 kB
public,notifications,24 kB,0 bytes,16 kB
auth,schema_migrations,24 kB,8192 bytes,16 kB
realtime,messages_2026_10_01,24 kB,0 bytes,16 kB
auth,mfa_challenges,24 kB,0 bytes,16 kB
public,room_activity,24 kB,0 bytes,16 kB
public,user_levels,24 kB,8192 bytes,16 kB
storage,s3_multipart_uploads,24 kB,0 bytes,16 kB
auth,mfa_recovery_codes,24 kB,0 bytes,16 kB
auth,mfa_recovery_code_sets,24 kB,0 bytes,24 kB
realtime,messages_2026_09_30,24 kB,0 bytes,16 kB
realtime,messages_2026_10_06,24 kB,0 bytes,16 kB
public,xp_transactions,24 kB,0 bytes,16 kB
public,user_conversation_goals,24 kB,8192 bytes,16 kB
auth,audit_log_entries,24 kB,0 bytes,16 kB
storage,buckets_analytics,24 kB,0 bytes,16 kB
realtime,messages_2026_10_02,24 kB,0 bytes,16 kB
vault,secrets,24 kB,0 bytes,16 kB
storage,vector_indexes,24 kB,0 bytes,16 kB
public,user_restrictions,24 kB,0 bytes,16 kB
realtime,messages_2026_10_04,24 kB,0 bytes,16 kB
auth,instances,16 kB,0 bytes,8192 bytes
storage,s3_multipart_uploads_parts,16 kB,0 bytes,8192 bytes
public,user_blocks,16 kB,0 bytes,16 kB
public,organization_interests,16 kB,0 bytes,16 kB
public,organization_members,16 kB,0 bytes,8192 bytes
storage,buckets_vectors,16 kB,0 bytes,8192 bytes
public,room_follows,8192 bytes,0 bytes,8192 bytes
realtime,messages,0 bytes,0 bytes,0 bytes

id,name,owner,created_at,updated_at,public,file_size_limit,allowed_mime_types
profile-media,profile-media,null,2026-10-02 09:06:23.564117+00,2026-10-02 09:06:23.564117+00,false,null,null
room-media,room-media,null,2026-09-30 18:04:44.078425+00,2026-09-30 18:04:44.078425+00,false,null,null

schema_name,table_name,policy_name,permissive,roles,command,using_expression,with_check
storage,objects,Users can delete their own profile avatar,PERMISSIVE,{authenticated},DELETE,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),null
storage,objects,Users can read profile avatars,PERMISSIVE,{authenticated},SELECT,(bucket_id = 'profile-media'::text),null
storage,objects,Users can update their own profile avatar,PERMISSIVE,{authenticated},UPDATE,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text))
storage,objects,Users can upload their own profile avatar,PERMISSIVE,{authenticated},INSERT,null,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text))
storage,objects,onego_create_org_logo_delete,PERMISSIVE,{authenticated},DELETE,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'organizations'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),null
storage,objects,onego_create_org_logo_insert,PERMISSIVE,{authenticated},INSERT,null,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'organizations'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text))
storage,objects,onego_create_post_media_delete,PERMISSIVE,{authenticated},DELETE,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'posts'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),null
storage,objects,onego_create_post_media_insert,PERMISSIVE,{authenticated},INSERT,null,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'posts'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text))
storage,objects,onego_create_post_media_read,PERMISSIVE,{authenticated},SELECT,"((bucket_id = 'profile-media'::text) AND ((((storage.foldername(name))[1] = 'posts'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)) OR (EXISTS ( SELECT 1
   FROM (post_media pm
     JOIN posts p ON ((p.id = pm.post_id)))
  WHERE ((pm.media_url = objects.name) AND (p.visibility = 'public'::room_visibility))))))",null
storage,objects,onego_room_media_delete_v1,PERMISSIVE,{authenticated},DELETE,"((bucket_id = 'room-media'::text) AND (split_part(name, '/'::text, 2) = ( SELECT (auth.uid())::text AS uid)))",null
storage,objects,onego_room_media_insert_v1,PERMISSIVE,{authenticated},INSERT,null,"((bucket_id = 'room-media'::text) AND (split_part(name, '/'::text, 2) = ( SELECT (auth.uid())::text AS uid)) AND (EXISTS ( SELECT 1
   FROM room_members rm
  WHERE (((rm.room_id)::text = split_part(objects.name, '/'::text, 1)) AND (rm.user_id = ( SELECT auth.uid() AS uid))))))"
storage,objects,onego_room_media_select_v1,PERMISSIVE,{authenticated},SELECT,"((bucket_id = 'room-media'::text) AND (EXISTS ( SELECT 1
   FROM room_members rm
  WHERE (((rm.room_id)::text = split_part(objects.name, '/'::text, 1)) AND (rm.user_id = ( SELECT auth.uid() AS uid))))))",null
storage,objects,profile_media_cover_delete,PERMISSIVE,{authenticated},DELETE,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'covers'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),null
storage,objects,profile_media_cover_insert,PERMISSIVE,{authenticated},INSERT,null,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'covers'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text))
storage,objects,profile_media_cover_select,PERMISSIVE,{authenticated},SELECT,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'covers'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),null
storage,objects,profile_media_cover_update,PERMISSIVE,{authenticated},UPDATE,((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'covers'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)),((bucket_id = 'profile-media'::text) AND ((storage.foldername(name))[1] = 'covers'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text))

extension_name,version,schema_name
pg_stat_statements,1.11,extensions
pgcrypto,1.3,extensions
plpgsql,1.0,pg_catalog
supabase_vault,0.3.1,vault
uuid-ossp,1.1,extensions

schema_name
auth
extensions
graphql
graphql_public
information_schema
pg_catalog
pg_temp_18
pg_temp_2
pg_temp_22
pg_temp_35
pg_temp_4
pg_temp_41
pg_temp_43
pg_temp_56
pg_temp_58
pg_toast
pg_toast_temp_18
pg_toast_temp_2
pg_toast_temp_22
pg_toast_temp_35
pg_toast_temp_4
pg_toast_temp_41
pg_toast_temp_43
pg_toast_temp_56
pg_toast_temp_58
pgbouncer
public
realtime
storage
vault

table_schema,table_name,columns
auth,audit_log_entries,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""instance_id"",""default"":null,""nullable"":""YES"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""json"",""type"":""json"",""column"":""payload"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""varchar"",""type"":""character varying"",""column"":""ip_address"",""default"":""''::character varying"",""nullable"":""NO"",""position"":5,""max_length"":64}]"
auth,custom_oauth_providers,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""provider_type"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""identifier"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""client_id"",""default"":null,""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""client_secret"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""_text"",""type"":""ARRAY"",""column"":""acceptable_client_ids"",""default"":""'{}'::text[]"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""_text"",""type"":""ARRAY"",""column"":""scopes"",""default"":""'{}'::text[]"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""pkce_enabled"",""default"":""true"",""nullable"":""NO"",""position"":9,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""attribute_mapping"",""default"":""'{}'::jsonb"",""nullable"":""NO"",""position"":10,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""authorization_params"",""default"":""'{}'::jsonb"",""nullable"":""NO"",""position"":11,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""enabled"",""default"":""true"",""nullable"":""NO"",""position"":12,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""email_optional"",""default"":""false"",""nullable"":""NO"",""position"":13,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""issuer"",""default"":null,""nullable"":""YES"",""position"":14,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""discovery_url"",""default"":null,""nullable"":""YES"",""position"":15,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""skip_nonce_check"",""default"":""false"",""nullable"":""NO"",""position"":16,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""cached_discovery"",""default"":null,""nullable"":""YES"",""position"":17,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""discovery_cached_at"",""default"":null,""nullable"":""YES"",""position"":18,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""authorization_url"",""default"":null,""nullable"":""YES"",""position"":19,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""token_url"",""default"":null,""nullable"":""YES"",""position"":20,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""userinfo_url"",""default"":null,""nullable"":""YES"",""position"":21,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""jwks_uri"",""default"":null,""nullable"":""YES"",""position"":22,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":23,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":24,""max_length"":null},{""udt"":""_text"",""type"":""ARRAY"",""column"":""custom_claims_allowlist"",""default"":""'{}'::text[]"",""nullable"":""NO"",""position"":25,""max_length"":null}]"
auth,flow_state,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""YES"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""auth_code"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""code_challenge_method"",""type"":""USER-DEFINED"",""column"":""code_challenge_method"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""code_challenge"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""provider_type"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""provider_access_token"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""provider_refresh_token"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""authentication_method"",""default"":null,""nullable"":""NO"",""position"":11,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""auth_code_issued_at"",""default"":null,""nullable"":""YES"",""position"":12,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""invite_token"",""default"":null,""nullable"":""YES"",""position"":13,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""referrer"",""default"":null,""nullable"":""YES"",""position"":14,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""oauth_client_state_id"",""default"":null,""nullable"":""YES"",""position"":15,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""linking_target_id"",""default"":null,""nullable"":""YES"",""position"":16,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""email_optional"",""default"":""false"",""nullable"":""NO"",""position"":17,""max_length"":null}]"
auth,identities,"[{""udt"":""text"",""type"":""text"",""column"":""provider_id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""identity_data"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""provider"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""last_sign_in_at"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""email"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":9,""max_length"":null}]"
auth,instances,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""uuid"",""default"":null,""nullable"":""YES"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""raw_base_config"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null}]"
auth,mfa_amr_claims,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""session_id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""authentication_method"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":5,""max_length"":null}]"
auth,mfa_challenges,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""factor_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""verified_at"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""inet"",""type"":""inet"",""column"":""ip_address"",""default"":null,""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""otp_code"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""web_authn_session_data"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null}]"
auth,mfa_factors,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""friendly_name"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""factor_type"",""type"":""USER-DEFINED"",""column"":""factor_type"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""factor_status"",""type"":""USER-DEFINED"",""column"":""status"",""default"":null,""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":null,""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""secret"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""phone"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""last_challenged_at"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""web_authn_credential"",""default"":null,""nullable"":""YES"",""position"":11,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""web_authn_aaguid"",""default"":null,""nullable"":""YES"",""position"":12,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""last_webauthn_challenge_data"",""default"":null,""nullable"":""YES"",""position"":13,""max_length"":null}]"
auth,mfa_recovery_code_sets,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""mfa_factor_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""int4"",""type"":""integer"",""column"":""failed_verification_count"",""default"":""0"",""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""verification_locked_until"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null}]"
auth,mfa_recovery_codes,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""mfa_recovery_code_set_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""code_hash"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""consumed_at"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":5,""max_length"":null}]"
auth,oauth_authorizations,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""authorization_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""client_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""redirect_uri"",""default"":null,""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""scope"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""state"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""resource"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""code_challenge"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""code_challenge_method"",""type"":""USER-DEFINED"",""column"":""code_challenge_method"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null},{""udt"":""oauth_response_type"",""type"":""USER-DEFINED"",""column"":""response_type"",""default"":""'code'::auth.oauth_response_type"",""nullable"":""NO"",""position"":11,""max_length"":null},{""udt"":""oauth_authorization_status"",""type"":""USER-DEFINED"",""column"":""status"",""default"":""'pending'::auth.oauth_authorization_status"",""nullable"":""NO"",""position"":12,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""authorization_code"",""default"":null,""nullable"":""YES"",""position"":13,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":14,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""expires_at"",""default"":""(now() + '00:03:00'::interval)"",""nullable"":""NO"",""position"":15,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""approved_at"",""default"":null,""nullable"":""YES"",""position"":16,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""nonce"",""default"":null,""nullable"":""YES"",""position"":17,""max_length"":null}]"
auth,oauth_client_states,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""provider_type"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""code_verifier"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null}]"
auth,oauth_clients,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""client_secret_hash"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""oauth_registration_type"",""type"":""USER-DEFINED"",""column"":""registration_type"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""redirect_uris"",""default"":null,""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""grant_types"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""client_name"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""client_uri"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""logo_uri"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":10,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":11,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""deleted_at"",""default"":null,""nullable"":""YES"",""position"":12,""max_length"":null},{""udt"":""oauth_client_type"",""type"":""USER-DEFINED"",""column"":""client_type"",""default"":""'confidential'::auth.oauth_client_type"",""nullable"":""NO"",""position"":13,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""token_endpoint_auth_method"",""default"":null,""nullable"":""NO"",""position"":14,""max_length"":null}]"
auth,oauth_consents,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""client_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""scopes"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""granted_at"",""default"":""now()"",""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""revoked_at"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null}]"
auth,one_time_tokens,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""one_time_token_type"",""type"":""USER-DEFINED"",""column"":""token_type"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""token_hash"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""relates_to"",""default"":null,""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""expires_at"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null}]"
auth,refresh_tokens,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""instance_id"",""default"":null,""nullable"":""YES"",""position"":1,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""id"",""default"":""nextval('auth.refresh_tokens_id_seq'::regclass)"",""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""varchar"",""type"":""character varying"",""column"":""token"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":255},{""udt"":""varchar"",""type"":""character varying"",""column"":""user_id"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":255},{""udt"":""bool"",""type"":""boolean"",""column"":""revoked"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""varchar"",""type"":""character varying"",""column"":""parent"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":255},{""udt"":""uuid"",""type"":""uuid"",""column"":""session_id"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null}]"
auth,saml_providers,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""sso_provider_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""entity_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""metadata_xml"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""metadata_url"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""attribute_mapping"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name_id_format"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null}]"
auth,saml_relay_states,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""sso_provider_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""request_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""for_email"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""redirect_to"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""flow_state_id"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null}]"
auth,schema_migrations,"[{""udt"":""varchar"",""type"":""character varying"",""column"":""version"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":255}]"
auth,scim_tokens,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""sso_provider_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""token_hash"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""prefix"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""expires_at"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""revoked_at"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""last_used_at"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null}]"
auth,scim_users,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""sso_provider_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""resource"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""user_name"",""default"":null,""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""external_id"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""active"",""default"":null,""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":9,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""deleted_at"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null}]"
auth,sessions,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""factor_id"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""aal_level"",""type"":""USER-DEFINED"",""column"":""aal"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""not_after"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""refreshed_at"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""user_agent"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""inet"",""type"":""inet"",""column"":""ip"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""tag"",""default"":null,""nullable"":""YES"",""position"":11,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""oauth_client_id"",""default"":null,""nullable"":""YES"",""position"":12,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""refresh_token_hmac_key"",""default"":null,""nullable"":""YES"",""position"":13,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""refresh_token_counter"",""default"":null,""nullable"":""YES"",""position"":14,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""scopes"",""default"":null,""nullable"":""YES"",""position"":15,""max_length"":null}]"
auth,sso_domains,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""sso_provider_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""domain"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null}]"
auth,sso_providers,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""resource_id"",""default"":null,""nullable"":""YES"",""position"":2,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""disabled"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null}]"
auth,users,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""instance_id"",""default"":null,""nullable"":""YES"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""varchar"",""type"":""character varying"",""column"":""aud"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":255},{""udt"":""varchar"",""type"":""character varying"",""column"":""role"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":255},{""udt"":""varchar"",""type"":""character varying"",""column"":""email"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":255},{""udt"":""varchar"",""type"":""character varying"",""column"":""encrypted_password"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":255},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""email_confirmed_at"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""invited_at"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""varchar"",""type"":""character varying"",""column"":""confirmation_token"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":255},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""confirmation_sent_at"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null},{""udt"":""varchar"",""type"":""character varying"",""column"":""recovery_token"",""default"":null,""nullable"":""YES"",""position"":11,""max_length"":255},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""recovery_sent_at"",""default"":null,""nullable"":""YES"",""position"":12,""max_length"":null},{""udt"":""varchar"",""type"":""character varying"",""column"":""email_change_token_new"",""default"":null,""nullable"":""YES"",""position"":13,""max_length"":255},{""udt"":""varchar"",""type"":""character varying"",""column"":""email_change"",""default"":null,""nullable"":""YES"",""position"":14,""max_length"":255},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""email_change_sent_at"",""default"":null,""nullable"":""YES"",""position"":15,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""last_sign_in_at"",""default"":null,""nullable"":""YES"",""position"":16,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""raw_app_meta_data"",""default"":null,""nullable"":""YES"",""position"":17,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""raw_user_meta_data"",""default"":null,""nullable"":""YES"",""position"":18,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""is_super_admin"",""default"":null,""nullable"":""YES"",""position"":19,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""YES"",""position"":20,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":null,""nullable"":""YES"",""position"":21,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""phone"",""default"":""NULL::character varying"",""nullable"":""YES"",""position"":22,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""phone_confirmed_at"",""default"":null,""nullable"":""YES"",""position"":23,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""phone_change"",""default"":""''::character varying"",""nullable"":""YES"",""position"":24,""max_length"":null},{""udt"":""varchar"",""type"":""character varying"",""column"":""phone_change_token"",""default"":""''::character varying"",""nullable"":""YES"",""position"":25,""max_length"":255},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""phone_change_sent_at"",""default"":null,""nullable"":""YES"",""position"":26,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""confirmed_at"",""default"":null,""nullable"":""YES"",""position"":27,""max_length"":null},{""udt"":""varchar"",""type"":""character varying"",""column"":""email_change_token_current"",""default"":""''::character varying"",""nullable"":""YES"",""position"":28,""max_length"":255},{""udt"":""int2"",""type"":""smallint"",""column"":""email_change_confirm_status"",""default"":""0"",""nullable"":""YES"",""position"":29,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""banned_until"",""default"":null,""nullable"":""YES"",""position"":30,""max_length"":null},{""udt"":""varchar"",""type"":""character varying"",""column"":""reauthentication_token"",""default"":""''::character varying"",""nullable"":""YES"",""position"":31,""max_length"":255},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""reauthentication_sent_at"",""default"":null,""nullable"":""YES"",""position"":32,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""is_sso_user"",""default"":""false"",""nullable"":""NO"",""position"":33,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""deleted_at"",""default"":null,""nullable"":""YES"",""position"":34,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""is_anonymous"",""default"":""false"",""nullable"":""NO"",""position"":35,""max_length"":null}]"
auth,webauthn_challenges,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""YES"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""challenge_type"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""session_data"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""expires_at"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null}]"
auth,webauthn_credentials,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""bytea"",""type"":""bytea"",""column"":""credential_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""bytea"",""type"":""bytea"",""column"":""public_key"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""attestation_type"",""default"":""''::text"",""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""aaguid"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""sign_count"",""default"":""0"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""transports"",""default"":""'[]'::jsonb"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""backup_eligible"",""default"":""false"",""nullable"":""NO"",""position"":9,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""backed_up"",""default"":""false"",""nullable"":""NO"",""position"":10,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""friendly_name"",""default"":""''::text"",""nullable"":""NO"",""position"":11,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":12,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":13,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""last_used_at"",""default"":null,""nullable"":""YES"",""position"":14,""max_length"":null}]"
extensions,pg_stat_statements,"[{""udt"":""oid"",""type"":""oid"",""column"":""userid"",""default"":null,""nullable"":""YES"",""position"":1,""max_length"":null},{""udt"":""oid"",""type"":""oid"",""column"":""dbid"",""default"":null,""nullable"":""YES"",""position"":2,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""toplevel"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""queryid"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""query"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""plans"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""total_plan_time"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""min_plan_time"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""max_plan_time"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""mean_plan_time"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""stddev_plan_time"",""default"":null,""nullable"":""YES"",""position"":11,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""calls"",""default"":null,""nullable"":""YES"",""position"":12,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""total_exec_time"",""default"":null,""nullable"":""YES"",""position"":13,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""min_exec_time"",""default"":null,""nullable"":""YES"",""position"":14,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""max_exec_time"",""default"":null,""nullable"":""YES"",""position"":15,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""mean_exec_time"",""default"":null,""nullable"":""YES"",""position"":16,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""stddev_exec_time"",""default"":null,""nullable"":""YES"",""position"":17,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""rows"",""default"":null,""nullable"":""YES"",""position"":18,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""shared_blks_hit"",""default"":null,""nullable"":""YES"",""position"":19,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""shared_blks_read"",""default"":null,""nullable"":""YES"",""position"":20,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""shared_blks_dirtied"",""default"":null,""nullable"":""YES"",""position"":21,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""shared_blks_written"",""default"":null,""nullable"":""YES"",""position"":22,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""local_blks_hit"",""default"":null,""nullable"":""YES"",""position"":23,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""local_blks_read"",""default"":null,""nullable"":""YES"",""position"":24,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""local_blks_dirtied"",""default"":null,""nullable"":""YES"",""position"":25,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""local_blks_written"",""default"":null,""nullable"":""YES"",""position"":26,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""temp_blks_read"",""default"":null,""nullable"":""YES"",""position"":27,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""temp_blks_written"",""default"":null,""nullable"":""YES"",""position"":28,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""shared_blk_read_time"",""default"":null,""nullable"":""YES"",""position"":29,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""shared_blk_write_time"",""default"":null,""nullable"":""YES"",""position"":30,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""local_blk_read_time"",""default"":null,""nullable"":""YES"",""position"":31,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""local_blk_write_time"",""default"":null,""nullable"":""YES"",""position"":32,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""temp_blk_read_time"",""default"":null,""nullable"":""YES"",""position"":33,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""temp_blk_write_time"",""default"":null,""nullable"":""YES"",""position"":34,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""wal_records"",""default"":null,""nullable"":""YES"",""position"":35,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""wal_fpi"",""default"":null,""nullable"":""YES"",""position"":36,""max_length"":null},{""udt"":""numeric"",""type"":""numeric"",""column"":""wal_bytes"",""default"":null,""nullable"":""YES"",""position"":37,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""jit_functions"",""default"":null,""nullable"":""YES"",""position"":38,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""jit_generation_time"",""default"":null,""nullable"":""YES"",""position"":39,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""jit_inlining_count"",""default"":null,""nullable"":""YES"",""position"":40,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""jit_inlining_time"",""default"":null,""nullable"":""YES"",""position"":41,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""jit_optimization_count"",""default"":null,""nullable"":""YES"",""position"":42,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""jit_optimization_time"",""default"":null,""nullable"":""YES"",""position"":43,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""jit_emission_count"",""default"":null,""nullable"":""YES"",""position"":44,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""jit_emission_time"",""default"":null,""nullable"":""YES"",""position"":45,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""jit_deform_count"",""default"":null,""nullable"":""YES"",""position"":46,""max_length"":null},{""udt"":""float8"",""type"":""double precision"",""column"":""jit_deform_time"",""default"":null,""nullable"":""YES"",""position"":47,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""stats_since"",""default"":null,""nullable"":""YES"",""position"":48,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""minmax_stats_since"",""default"":null,""nullable"":""YES"",""position"":49,""max_length"":null}]"
extensions,pg_stat_statements_info,"[{""udt"":""int8"",""type"":""bigint"",""column"":""dealloc"",""default"":null,""nullable"":""YES"",""position"":1,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""stats_reset"",""default"":null,""nullable"":""YES"",""position"":2,""max_length"":null}]"
public,comments,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""post_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""author_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""body"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""parent_comment_id"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null}]"
public,conversation_goals,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""slug"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""label"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""icon"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""int4"",""type"":""integer"",""column"":""sort_order"",""default"":""0"",""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""status"",""default"":""'active'::text"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null}]"
public,interest_categories,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""slug"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""description"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""int4"",""type"":""integer"",""column"":""sort_order"",""default"":""0"",""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""status"",""default"":""'active'::text"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null}]"
public,interests,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""status"",""default"":""'active'::text"",""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""category_id"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""slug"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""int4"",""type"":""integer"",""column"":""sort_order"",""default"":""0"",""nullable"":""NO"",""position"":7,""max_length"":null}]"
public,levels,"[{""udt"":""int2"",""type"":""smallint"",""column"":""id"",""default"":""nextval('levels_id_seq'::regclass)"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""int2"",""type"":""smallint"",""column"":""level_number"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""minimum_xp"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""is_active"",""default"":""true"",""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null}]"
public,moderation_actions,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""actor_user_id"",""default"":null,""nullable"":""YES"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""target_user_id"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""target_room_id"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""target_message_id"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""action"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""reason"",""default"":null,""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""metadata"",""default"":""'{}'::jsonb"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":9,""max_length"":null}]"
public,notifications,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""type"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""title"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""body"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""reference_id"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""read_at"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":8,""max_length"":null}]"
public,organization_interests,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""organization_id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""interest_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":3,""max_length"":null}]"
public,organization_members,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""organization_id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""role"",""default"":""'member'::text"",""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":4,""max_length"":null}]"
public,organizations,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""username"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""description"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""logo_url"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""city"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""organization_status"",""type"":""USER-DEFINED"",""column"":""status"",""default"":""'active'::organization_status"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""owner_id"",""default"":null,""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":9,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":10,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""is_verified"",""default"":""false"",""nullable"":""NO"",""position"":11,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""website_url"",""default"":null,""nullable"":""YES"",""position"":12,""max_length"":null}]"
public,post_media,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""post_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""media_url"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""media_type"",""default"":""'image'::text"",""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""int2"",""type"":""smallint"",""column"":""sort_order"",""default"":""0"",""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null}]"
public,post_reactions,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""post_id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""reaction_type"",""default"":""'like'::text"",""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":4,""max_length"":null}]"
public,post_shares,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""post_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":4,""max_length"":null}]"
public,posts,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""author_user_id"",""default"":null,""nullable"":""YES"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""author_organization_id"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""room_id"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""topic_id"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""body"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""room_visibility"",""type"":""USER-DEFINED"",""column"":""visibility"",""default"":""'public'::room_visibility"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":9,""max_length"":null}]"
public,private_chat_members,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""chat_id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""role"",""default"":""'member'::text"",""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""joined_at"",""default"":""now()"",""nullable"":""NO"",""position"":4,""max_length"":null}]"
public,private_chats,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""conversation_type"",""type"":""USER-DEFINED"",""column"":""chat_type"",""default"":""'direct'::conversation_type"",""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""image_url"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""created_by"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null}]"
public,private_messages,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""chat_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""sender_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""message_type"",""type"":""USER-DEFINED"",""column"":""message_type"",""default"":""'text'::message_type"",""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""message_body"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""media_url"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""read_at"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null}]"
public,profiles,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""username"",""default"":null,""nullable"":""YES"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""display_name"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""profile_photo_url"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""date"",""type"":""date"",""column"":""date_of_birth"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""city"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""bio"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""user_role"",""type"":""USER-DEFINED"",""column"":""role"",""default"":""'user'::user_role"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""user_status"",""type"":""USER-DEFINED"",""column"":""status"",""default"":""'active'::user_status"",""nullable"":""NO"",""position"":9,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""last_seen_at"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":11,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":12,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""country"",""default"":null,""nullable"":""YES"",""position"":13,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""language"",""default"":null,""nullable"":""YES"",""position"":14,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""onboarding_step"",""default"":""'identity'::text"",""nullable"":""NO"",""position"":15,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""onboarding_completed_at"",""default"":null,""nullable"":""YES"",""position"":16,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""quote"",""default"":null,""nullable"":""YES"",""position"":17,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""cover_image_url"",""default"":null,""nullable"":""YES"",""position"":18,""max_length"":null}]"
public,reports,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""reporter_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""reported_user_id"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""room_id"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""message_id"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""reason"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""description"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""report_status"",""type"":""USER-DEFINED"",""column"":""status"",""default"":""'open'::report_status"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":9,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""resolved_at"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null}]"
public,room_activity,"[{""udt"":""int8"",""type"":""bigint"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""room_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""activity_type"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":5,""max_length"":null}]"
public,room_call_requests,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""room_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""requester_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""call_type"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""status"",""default"":""'pending'::text"",""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""responder_id"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""responded_at"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""ended_at"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null}]"
public,room_categories,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""status"",""default"":""'active'::text"",""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":4,""max_length"":null}]"
public,room_follows,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""room_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":3,""max_length"":null}]"
public,room_interests,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""room_id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""interest_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":3,""max_length"":null}]"
public,room_members,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""room_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""room_member_role"",""type"":""USER-DEFINED"",""column"":""role"",""default"":""'member'::room_member_role"",""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""room_member_status"",""type"":""USER-DEFINED"",""column"":""status"",""default"":""'active'::room_member_status"",""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""joined_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""left_at"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""muted_until"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null}]"
public,room_messages,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""room_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""sender_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""message_type"",""type"":""USER-DEFINED"",""column"":""message_type"",""default"":""'text'::message_type"",""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""message_body"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""media_url"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""moderation_status"",""type"":""USER-DEFINED"",""column"":""moderation_status"",""default"":""'pending'::moderation_status"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""deleted_at"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""int4"",""type"":""integer"",""column"":""audio_duration_ms"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""audio_mime_type"",""default"":null,""nullable"":""YES"",""position"":11,""max_length"":null}]"
public,rooms,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""creator_id"",""default"":null,""nullable"":""YES"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""category_id"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""description"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""room_type"",""type"":""USER-DEFINED"",""column"":""room_type"",""default"":""'temporary'::room_type"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""room_visibility"",""type"":""USER-DEFINED"",""column"":""visibility"",""default"":""'public'::room_visibility"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""room_status"",""type"":""USER-DEFINED"",""column"":""status"",""default"":""'active'::room_status"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""start_time"",""default"":""now()"",""nullable"":""NO"",""position"":9,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""expires_at"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null},{""udt"":""int4"",""type"":""integer"",""column"":""max_participants"",""default"":""50"",""nullable"":""NO"",""position"":11,""max_length"":null},{""udt"":""int4"",""type"":""integer"",""column"":""current_participants"",""default"":""0"",""nullable"":""NO"",""position"":12,""max_length"":null},{""udt"":""numeric"",""type"":""numeric"",""column"":""trending_score"",""default"":""0"",""nullable"":""NO"",""position"":13,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":14,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":15,""max_length"":null}]"
public,system_settings,"[{""udt"":""text"",""type"":""text"",""column"":""key"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""value"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""description"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":4,""max_length"":null}]"
public,user_blocks,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""blocker_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""blocked_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":4,""max_length"":null}]"
public,user_conversation_goals,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""goal_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":3,""max_length"":null}]"
public,user_follows,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""follower_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""followed_user_id"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""followed_organization_id"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":5,""max_length"":null}]"
public,user_interests,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""interest_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":3,""max_length"":null}]"
public,user_levels,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""int2"",""type"":""smallint"",""column"":""level_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""xp"",""default"":""0"",""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":4,""max_length"":null}]"
public,user_restrictions,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""restriction_scope"",""type"":""USER-DEFINED"",""column"":""scope"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""restriction_type"",""type"":""USER-DEFINED"",""column"":""restriction_type"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""room_id"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""reason"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""starts_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""ends_at"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""active"",""default"":""true"",""nullable"":""NO"",""position"":9,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":10,""max_length"":null}]"
public,xp_transactions,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""user_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""action"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""int4"",""type"":""integer"",""column"":""xp"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""reference_id"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null}]"
realtime,messages,"[{""udt"":""text"",""type"":""text"",""column"":""topic"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""extension"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""payload"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""event"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""private"",""default"":""false"",""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""inserted_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""bytea"",""type"":""bytea"",""column"":""binary_payload"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""skip_broadcast"",""default"":""false"",""nullable"":""NO"",""position"":10,""max_length"":null}]"
realtime,messages_2026_09_30,"[{""udt"":""text"",""type"":""text"",""column"":""topic"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""extension"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""payload"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""event"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""private"",""default"":""false"",""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""inserted_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""bytea"",""type"":""bytea"",""column"":""binary_payload"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""skip_broadcast"",""default"":""false"",""nullable"":""NO"",""position"":10,""max_length"":null}]"
realtime,messages_2026_10_01,"[{""udt"":""text"",""type"":""text"",""column"":""topic"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""extension"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""payload"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""event"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""private"",""default"":""false"",""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""inserted_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""bytea"",""type"":""bytea"",""column"":""binary_payload"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""skip_broadcast"",""default"":""false"",""nullable"":""NO"",""position"":10,""max_length"":null}]"
realtime,messages_2026_10_02,"[{""udt"":""text"",""type"":""text"",""column"":""topic"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""extension"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""payload"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""event"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""private"",""default"":""false"",""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""inserted_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""bytea"",""type"":""bytea"",""column"":""binary_payload"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""skip_broadcast"",""default"":""false"",""nullable"":""NO"",""position"":10,""max_length"":null}]"
realtime,messages_2026_10_03,"[{""udt"":""text"",""type"":""text"",""column"":""topic"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""extension"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""payload"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""event"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""private"",""default"":""false"",""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""inserted_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""bytea"",""type"":""bytea"",""column"":""binary_payload"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""skip_broadcast"",""default"":""false"",""nullable"":""NO"",""position"":10,""max_length"":null}]"
realtime,messages_2026_10_04,"[{""udt"":""text"",""type"":""text"",""column"":""topic"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""extension"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""payload"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""event"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""private"",""default"":""false"",""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""inserted_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""bytea"",""type"":""bytea"",""column"":""binary_payload"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""skip_broadcast"",""default"":""false"",""nullable"":""NO"",""position"":10,""max_length"":null}]"
realtime,messages_2026_10_05,"[{""udt"":""text"",""type"":""text"",""column"":""topic"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""extension"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""payload"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""event"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""private"",""default"":""false"",""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""inserted_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""bytea"",""type"":""bytea"",""column"":""binary_payload"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""skip_broadcast"",""default"":""false"",""nullable"":""NO"",""position"":10,""max_length"":null}]"
realtime,messages_2026_10_06,"[{""udt"":""text"",""type"":""text"",""column"":""topic"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""extension"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""payload"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""event"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""private"",""default"":""false"",""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""inserted_at"",""default"":""now()"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""bytea"",""type"":""bytea"",""column"":""binary_payload"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""skip_broadcast"",""default"":""false"",""nullable"":""NO"",""position"":10,""max_length"":null}]"
realtime,schema_migrations,"[{""udt"":""int8"",""type"":""bigint"",""column"":""version"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""inserted_at"",""default"":""now()"",""nullable"":""YES"",""position"":2,""max_length"":null}]"
realtime,subscription,"[{""udt"":""int8"",""type"":""bigint"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""subscription_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""regclass"",""type"":""regclass"",""column"":""entity"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""_user_defined_filter"",""type"":""ARRAY"",""column"":""filters"",""default"":""'{}'::realtime.user_defined_filter[]"",""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""claims"",""default"":null,""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""regrole"",""type"":""regrole"",""column"":""claims_role"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""created_at"",""default"":""timezone('utc'::text, now())"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""action_filter"",""default"":""'*'::text"",""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""_text"",""type"":""ARRAY"",""column"":""selected_columns"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null}]"
storage,buckets,"[{""udt"":""text"",""type"":""text"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""owner"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""public"",""default"":""false"",""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""avif_autodetection"",""default"":""false"",""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""file_size_limit"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""_text"",""type"":""ARRAY"",""column"":""allowed_mime_types"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""owner_id"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null},{""udt"":""buckettype"",""type"":""USER-DEFINED"",""column"":""type"",""default"":""'STANDARD'::storage.buckettype"",""nullable"":""NO"",""position"":11,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""versioning_status"",""default"":""'DISABLED'::text"",""nullable"":""NO"",""position"":12,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""lifecycle_configuration"",""default"":null,""nullable"":""YES"",""position"":13,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""lifecycle_configuration_generation"",""default"":null,""nullable"":""YES"",""position"":14,""max_length"":null}]"
storage,buckets_analytics,"[{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""buckettype"",""type"":""USER-DEFINED"",""column"":""type"",""default"":""'ANALYTICS'::storage.buckettype"",""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""format"",""default"":""'ICEBERG'::text"",""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""deleted_at"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null}]"
storage,buckets_vectors,"[{""udt"":""text"",""type"":""text"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""buckettype"",""type"":""USER-DEFINED"",""column"":""type"",""default"":""'VECTOR'::storage.buckettype"",""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":4,""max_length"":null}]"
storage,migrations,"[{""udt"":""int4"",""type"":""integer"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""varchar"",""type"":""character varying"",""column"":""name"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":100},{""udt"":""varchar"",""type"":""character varying"",""column"":""hash"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":40},{""udt"":""timestamp"",""type"":""timestamp without time zone"",""column"":""executed_at"",""default"":""CURRENT_TIMESTAMP"",""nullable"":""YES"",""position"":4,""max_length"":null}]"
storage,objects,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""bucket_id"",""default"":null,""nullable"":""YES"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""owner"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""last_accessed_at"",""default"":""now()"",""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""metadata"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""_text"",""type"":""ARRAY"",""column"":""path_tokens"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""version"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""owner_id"",""default"":null,""nullable"":""YES"",""position"":11,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""user_metadata"",""default"":null,""nullable"":""YES"",""position"":12,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""archived_at"",""default"":null,""nullable"":""YES"",""position"":13,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""is_delete_marker"",""default"":""false"",""nullable"":""NO"",""position"":14,""max_length"":null},{""udt"":""bool"",""type"":""boolean"",""column"":""is_versioned"",""default"":""false"",""nullable"":""NO"",""position"":15,""max_length"":null}]"
storage,s3_multipart_uploads,"[{""udt"":""text"",""type"":""text"",""column"":""id"",""default"":null,""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""in_progress_size"",""default"":""0"",""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""upload_signature"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""bucket_id"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""key"",""default"":null,""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""version"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""owner_id"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""user_metadata"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""metadata"",""default"":null,""nullable"":""YES"",""position"":10,""max_length"":null}]"
storage,s3_multipart_uploads_parts,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""upload_id"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""int8"",""type"":""bigint"",""column"":""size"",""default"":""0"",""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""int4"",""type"":""integer"",""column"":""part_number"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""bucket_id"",""default"":null,""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""key"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""etag"",""default"":null,""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""owner_id"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""version"",""default"":null,""nullable"":""NO"",""position"":9,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":10,""max_length"":null}]"
storage,vector_indexes,"[{""udt"":""text"",""type"":""text"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""NO"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""bucket_id"",""default"":null,""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""data_type"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""int4"",""type"":""integer"",""column"":""dimension"",""default"":null,""nullable"":""NO"",""position"":5,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""distance_metric"",""default"":null,""nullable"":""NO"",""position"":6,""max_length"":null},{""udt"":""jsonb"",""type"":""jsonb"",""column"":""metadata_configuration"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""now()"",""nullable"":""NO"",""position"":8,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""now()"",""nullable"":""NO"",""position"":9,""max_length"":null}]"
vault,decrypted_secrets,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":null,""nullable"":""YES"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""YES"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""description"",""default"":null,""nullable"":""YES"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""secret"",""default"":null,""nullable"":""YES"",""position"":4,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""decrypted_secret"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""key_id"",""default"":null,""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""bytea"",""type"":""bytea"",""column"":""nonce"",""default"":null,""nullable"":""YES"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":null,""nullable"":""YES"",""position"":8,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":null,""nullable"":""YES"",""position"":9,""max_length"":null}]"
vault,secrets,"[{""udt"":""uuid"",""type"":""uuid"",""column"":""id"",""default"":""gen_random_uuid()"",""nullable"":""NO"",""position"":1,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""name"",""default"":null,""nullable"":""YES"",""position"":2,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""description"",""default"":""''::text"",""nullable"":""NO"",""position"":3,""max_length"":null},{""udt"":""text"",""type"":""text"",""column"":""secret"",""default"":null,""nullable"":""NO"",""position"":4,""max_length"":null},{""udt"":""uuid"",""type"":""uuid"",""column"":""key_id"",""default"":null,""nullable"":""YES"",""position"":5,""max_length"":null},{""udt"":""bytea"",""type"":""bytea"",""column"":""nonce"",""default"":""vault._crypto_aead_det_noncegen()"",""nullable"":""YES"",""position"":6,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""created_at"",""default"":""CURRENT_TIMESTAMP"",""nullable"":""NO"",""position"":7,""max_length"":null},{""udt"":""timestamptz"",""type"":""timestamp with time zone"",""column"":""updated_at"",""default"":""CURRENT_TIMESTAMP"",""nullable"":""NO"",""position"":8,""max_length"":null}]"

