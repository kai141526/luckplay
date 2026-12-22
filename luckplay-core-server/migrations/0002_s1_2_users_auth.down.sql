-- 0002_s1_2_users_auth.down.sql
-- 回滚 S1.2 玩家主档、身份、会话与核验声明表

DROP TABLE IF EXISTS bd_user_verification_claims;
DROP TABLE IF EXISTS bd_user_sessions;
DROP TABLE IF EXISTS bd_user_identities;
DROP TABLE IF EXISTS bd_users;
