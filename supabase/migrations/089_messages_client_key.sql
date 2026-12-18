-- 089: 메시지 중복 저장 방지 키(client_key)
--
-- 화면이 메시지마다 만든 키를 함께 보낸다. 응답만 끊겨 '다시 보내기'를 눌러도 같은 키라 한 번만 저장된다.
-- 키는 보낸 사람 범위로만 유일하다 — 다른 사람 메시지의 존재 여부를 알아낼 수 없다
-- (메시지 id 를 그대로 키로 쓰면 예전 방 멤버가 '그 메시지가 아직 있는지' 확인할 수 있었다: 코덱스 검토).
-- 기존 행·옛 화면은 키 없이(null) 그대로 동작한다.

alter table public.messages add column if not exists client_key uuid;

create unique index if not exists messages_sender_client_key_uniq
  on public.messages (sender_id, client_key)
  where client_key is not null;

comment on column public.messages.client_key is '화면이 만든 전송 키 — 같은 보낸 사람 안에서 유일(다시 보내기 중복 저장 방지)';

-- API(PostgREST)가 새 칸을 바로 알도록 스키마를 다시 읽힌다 — 🔴 이 마이그레이션은 새 코드 배포보다 먼저 적용
notify pgrst, 'reload schema';
