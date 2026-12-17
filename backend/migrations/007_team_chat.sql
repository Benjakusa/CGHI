-- Team chat is part of the permission-controlled Notifications module.
-- Conversation membership scopes every message and shared attachment.
CREATE TABLE IF NOT EXISTS erp_chat_conversations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  created_by BIGINT NOT NULL REFERENCES erp_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_chat_members (
  conversation_id BIGINT NOT NULL REFERENCES erp_chat_conversations(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
  member_role TEXT NOT NULL DEFAULT 'member' CHECK (member_role IN ('admin','member')),
  added_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_erp_chat_members_user ON erp_chat_members(user_id, conversation_id);

CREATE TABLE IF NOT EXISTS erp_chat_messages (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id BIGINT NOT NULL REFERENCES erp_chat_conversations(id) ON DELETE CASCADE,
  sender_user_id BIGINT NOT NULL REFERENCES erp_users(id),
  body TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 5000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erp_chat_messages_conversation
  ON erp_chat_messages(conversation_id, id DESC);

CREATE TABLE IF NOT EXISTS erp_chat_attachments (
  message_id BIGINT NOT NULL REFERENCES erp_chat_messages(id) ON DELETE CASCADE,
  document_id BIGINT NOT NULL UNIQUE REFERENCES erp_documents(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (message_id, document_id)
);

CREATE INDEX IF NOT EXISTS idx_erp_chat_attachments_document ON erp_chat_attachments(document_id);
