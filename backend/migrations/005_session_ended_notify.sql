-- Live streams are bound to the session that opened them. When a session row goes away
-- (logout, a new login replacing it, cleanup of expired sessions), every backend instance
-- is told after commit and closes that session's streams. The payload is the token hash,
-- which is what the stream stores; it cannot be turned back into a usable token.
CREATE FUNCTION notify_session_ended() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('session_ended', OLD.token_hash);
  RETURN NULL;
END;
$$;

CREATE TRIGGER sessions_ended_notify
  AFTER DELETE ON sessions
  FOR EACH ROW
  EXECUTE FUNCTION notify_session_ended();
