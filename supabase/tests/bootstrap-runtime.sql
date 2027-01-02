-- 일회용 PostgreSQL 16 테스트 DB에서만 실행합니다. 실제 Supabase 프로젝트에 적용하지 않습니다.
-- 초기 설치의 실제 SQL 실행, 철회 불변성, 출처 링크 잠금, 권한 보안 회귀를 검증합니다.
BEGIN;

-- 설치된 두 검수 이력 보호 트리거가 문장 수준에서 활성화되는지 확인합니다.
DO $check$
BEGIN
  IF (SELECT count(DISTINCT tgrelid)
      FROM pg_catalog.pg_trigger
      WHERE tgrelid IN ('hanmo_private.source_reviews'::regclass, 'hanmo_private.review_approvals'::regclass)
        AND tgfoid = 'hanmo_private.guard_review_record()'::regprocedure
        AND tgenabled = 'O'
        AND pg_catalog.pg_get_triggerdef(oid) LIKE '% BEFORE TRUNCATE ON % FOR EACH STATEMENT %') <> 2 THEN
    RAISE EXCEPTION 'TEST FAILURE: review history TRUNCATE guards are unavailable';
  END IF;
END $check$;

INSERT INTO hanmo_private.data_sources
  (source_id, source_url, rights_status, rights_checked_at)
VALUES
  ('ci-source-a','https://example.org/a','ALLOWED',now()),
  ('ci-source-b','https://example.org/b','ALLOWED',now());

INSERT INTO hanmo_private.source_revisions
  (source_revision_id, source_id, content_sha256, observed_at)
VALUES
  ('ci-rev-a','ci-source-a',repeat('a',64),now()),
  ('ci-rev-b','ci-source-b',repeat('b',64),now());

INSERT INTO hanmo_private.data_snapshots
  (snapshot_id, schema_version, manifest_sha256, source_checked_at,
   valid_until, payload, review_state)
VALUES
  ('ci-published',1,repeat('c',64),now(),now()+interval '1 day',
   '{"notices":[],"offerings":[],"faq":[]}'::jsonb,'DRAFT'),
  ('ci-never-published',1,repeat('d',64),now(),now()+interval '1 day',
   '{"notices":[],"offerings":[],"faq":[]}'::jsonb,'DRAFT');

-- 검수자가 확인한 뒤 기록하기 전에 후보가 바뀌어도 이전 해시로 발행할 수 없습니다.
INSERT INTO hanmo_private.data_snapshots
  (snapshot_id,schema_version,manifest_sha256,source_checked_at,valid_until,payload)
SELECT candidate, 1, repeat('e',64), now(), now()+interval '1 day',
       '{"notices":[],"offerings":[],"faq":[]}'::jsonb
FROM (VALUES ('ci-stale-review'), ('ci-stale-approval'), ('ci-rejected')) AS inputs(candidate);

-- 필수 배열 하나라도 없으면 JSONB CHECK가 NULL로 통과하지 않아야 합니다.
DO $check$
BEGIN
  BEGIN
    INSERT INTO hanmo_private.data_snapshots
      (snapshot_id,schema_version,manifest_sha256,source_checked_at,valid_until,payload)
    VALUES ('ci-invalid-payload',1,repeat('e',64),now(),now()+interval '1 day','{"notices":[],"offerings":[]}'::jsonb);
    RAISE EXCEPTION 'TEST FAILURE: incomplete payload accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $check$;

-- 출처 연결은 검수 상태 READY 이전에 끝내야 합니다.
INSERT INTO hanmo_private.snapshot_sources(snapshot_id,source_revision_id)
SELECT snapshot_id, CASE WHEN snapshot_id='ci-never-published' THEN 'ci-rev-b' ELSE 'ci-rev-a' END
FROM hanmo_private.data_snapshots;

CREATE TEMP TABLE ci_inspected_payloads AS
SELECT snapshot_id, encode(sha256(convert_to(payload::text, 'UTF8')), 'hex') AS payload_sha256
FROM hanmo_private.data_snapshots;
UPDATE hanmo_private.data_snapshots
SET payload='{"notices":[{"id":"synthetic-updated"}],"offerings":[],"faq":[]}'::jsonb
WHERE snapshot_id IN ('ci-stale-review','ci-stale-approval');

INSERT INTO hanmo_private.source_reviews(snapshot_id,reviewer_id,manifest_sha256,payload_sha256,decision)
SELECT ds.snapshot_id, 'ci-reviewer', ds.manifest_sha256,
       CASE WHEN ds.snapshot_id='ci-stale-approval'
            THEN encode(sha256(convert_to(ds.payload::text, 'UTF8')), 'hex')
            ELSE inspected.payload_sha256 END,
       CASE WHEN ds.snapshot_id='ci-rejected' THEN 'REJECTED' ELSE 'APPROVED' END
FROM hanmo_private.data_snapshots ds JOIN ci_inspected_payloads inspected USING (snapshot_id);

INSERT INTO hanmo_private.review_approvals
  (snapshot_id,reviewer_id,approver_id,manifest_sha256,payload_sha256,decision)
SELECT ds.snapshot_id, 'ci-reviewer', 'ci-approver', ds.manifest_sha256,
       CASE WHEN ds.snapshot_id='ci-stale-review'
            THEN encode(sha256(convert_to(ds.payload::text, 'UTF8')), 'hex')
            ELSE inspected.payload_sha256 END,
       'APPROVED'
FROM hanmo_private.data_snapshots ds JOIN ci_inspected_payloads inspected USING (snapshot_id);

DO $check$
DECLARE target text;
BEGIN
  BEGIN
    UPDATE hanmo_private.source_reviews SET decision='APPROVED' WHERE snapshot_id='ci-rejected';
    RAISE EXCEPTION 'TEST FAILURE: rejection was rewritten';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%records are append-only%' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE hanmo_private.review_approvals SET payload_sha256=repeat('f',64)
      WHERE snapshot_id='ci-stale-approval';
    RAISE EXCEPTION 'TEST FAILURE: approval digest was rewritten';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%records are append-only%' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM hanmo_private.review_approvals WHERE snapshot_id='ci-rejected';
    RAISE EXCEPTION 'TEST FAILURE: approval was deleted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%records are append-only%' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM hanmo_private.source_reviews WHERE snapshot_id='ci-rejected';
    RAISE EXCEPTION 'TEST FAILURE: rejection was deleted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%records are append-only%' THEN RAISE; END IF;
  END;
  UPDATE hanmo_private.data_snapshots SET review_state='READY'
    WHERE snapshot_id IN ('ci-stale-review','ci-stale-approval','ci-rejected');
  FOREACH target IN ARRAY ARRAY['ci-stale-review','ci-stale-approval'] LOOP
    BEGIN
      PERFORM hanmo_private.publish_snapshot(target,'ci-operator');
      RAISE EXCEPTION 'TEST FAILURE: stale reviewed payload was published';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Independent review/approval not recorded%' THEN RAISE; END IF;
    END;
  END LOOP;
  BEGIN
    PERFORM hanmo_private.publish_snapshot('ci-rejected','ci-operator');
    RAISE EXCEPTION 'TEST FAILURE: rejected snapshot was published';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%A rejection requires a new reviewed snapshot%' THEN RAISE; END IF;
  END;
END $check$;

-- 스냅샷 링크를 유지한 채 출처의 식별 근거를 교체할 수 없어야 합니다.
DO $check$
BEGIN
  BEGIN
    UPDATE hanmo_private.source_revisions SET source_id='ci-source-b'
    WHERE source_revision_id='ci-rev-a';
    RAISE EXCEPTION 'TEST FAILURE: reviewed revision moved to another source';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Source identity is immutable%' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE hanmo_private.source_revisions SET content_sha256=repeat('f',64)
    WHERE source_revision_id='ci-rev-a';
    RAISE EXCEPTION 'TEST FAILURE: reviewed revision contents changed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Source identity is immutable%' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE hanmo_private.data_sources SET source_url='https://example.org/replaced'
    WHERE source_id='ci-source-a';
    RAISE EXCEPTION 'TEST FAILURE: reviewed source URL changed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Source identity is immutable%' THEN RAISE; END IF;
  END;
END $check$;

-- DRAFT 상태에서도 최초 검수/승인 기록이 생긴 뒤에는 출처를 바꿀 수 없습니다.
DO $check$
BEGIN
  BEGIN
    INSERT INTO hanmo_private.snapshot_sources(snapshot_id,source_revision_id)
      VALUES ('ci-published','ci-rev-b');
    RAISE EXCEPTION 'TEST FAILURE: reviewed DRAFT accepted new source';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Source links are immutable%' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM hanmo_private.snapshot_sources
      WHERE snapshot_id='ci-never-published' AND source_revision_id='ci-rev-b';
    RAISE EXCEPTION 'TEST FAILURE: reviewed DRAFT deleted source';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Source links are immutable%' THEN RAISE; END IF;
  END;
END $check$;
-- 검수가 끝난 DRAFT의 데이터와 해시/유효기간을 바꾸어 기존 승인을 재사용하지 못하게 합니다.
DO $check$
BEGIN
  BEGIN
    UPDATE hanmo_private.data_snapshots
       SET payload='{"notices":[{"id":"synthetic-changed"}],"offerings":[],"faq":[]}'::jsonb
     WHERE snapshot_id='ci-published';
    RAISE EXCEPTION 'TEST FAILURE: reviewed payload changed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Snapshot contents are immutable%' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE hanmo_private.data_snapshots SET manifest_sha256=repeat('f',64),valid_until=now()+interval '2 days'
     WHERE snapshot_id='ci-published';
    RAISE EXCEPTION 'TEST FAILURE: reviewed manifest metadata changed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Snapshot contents are immutable%' THEN RAISE; END IF;
  END;
END $check$;

UPDATE hanmo_private.data_snapshots SET review_state='READY'
WHERE snapshot_id IN ('ci-published','ci-never-published');

-- 정상 발행은 가능하되 공개판은 하나만 활성화합니다.
SELECT hanmo_private.publish_snapshot('ci-published','ci-operator');
DO $check$
BEGIN
  IF (SELECT count(*) FROM public.hanmo_public_snapshots
      WHERE snapshot_id='ci-published' AND is_active AND revoked_at IS NULL) <> 1 THEN
    RAISE EXCEPTION '정상 발행이 실패했습니다';
  END IF;
END $check$;

-- 출처 변경은 READY 또는 공개 이후에 허용되면 안 됩니다.
DO $check$
BEGIN
  BEGIN
    INSERT INTO hanmo_private.snapshot_sources(snapshot_id,source_revision_id)
    VALUES ('ci-published','ci-rev-b');
    RAISE EXCEPTION 'TEST FAILURE: published source was attached';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Source links are immutable%' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM hanmo_private.snapshot_sources
    WHERE snapshot_id='ci-never-published' AND source_revision_id='ci-rev-b';
    RAISE EXCEPTION 'TEST FAILURE: reviewed source was removed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Source links are immutable%' THEN RAISE; END IF;
  END;
END $check$;

-- 상태만 바꾸는 실수는 감사 없이 공개되는 판본을 남기지 않아야 합니다.
DO $check$
BEGIN
  BEGIN
    UPDATE hanmo_private.data_snapshots SET review_state='REVOKED' WHERE snapshot_id='ci-published';
    RAISE EXCEPTION 'TEST FAILURE: direct revocation accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Use revoke_snapshot%' THEN RAISE; END IF;
  END;
END $check$;

-- 수동 철회 후 예전 READY 승인으로 재발행을 우회할 수 없어야 합니다.
SELECT hanmo_private.revoke_snapshot('ci-published','ci-operator','검수 오류');
DO $check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM hanmo_private.data_snapshots
    WHERE snapshot_id='ci-published' AND review_state='REVOKED'
  ) OR NOT EXISTS (
    SELECT 1 FROM hanmo_private.release_audit
    WHERE snapshot_id='ci-published' AND action='REVOKE'
  ) THEN RAISE EXCEPTION '철회 상태나 감사 이력이 누락됐습니다'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.hanmo_public_snapshots
    WHERE snapshot_id='ci-published' AND (is_active OR revoked_at IS NULL)
  ) THEN RAISE EXCEPTION '철회 후 공개 상태가 남았습니다'; END IF;
  BEGIN
    UPDATE hanmo_private.data_snapshots SET review_state='READY'
    WHERE snapshot_id='ci-published';
    RAISE EXCEPTION 'TEST FAILURE: revoked READY restored';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Revoked snapshot cannot return%' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM hanmo_private.data_snapshots WHERE snapshot_id='ci-published';
    RAISE EXCEPTION 'TEST FAILURE: revoked snapshot deleted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Revoked snapshot cannot be deleted%' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE public.hanmo_public_snapshots SET is_active=true
    WHERE snapshot_id='ci-published';
    RAISE EXCEPTION 'TEST FAILURE: revoked publication reactivated';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Published snapshot contents and revocations are immutable%'
      AND SQLERRM NOT LIKE '%violates check constraint%' THEN RAISE; END IF;
  END;
END $check$;

-- 한 번도 발행하지 않은 후보도 원본 출처 권리 철회 시 영구 철회되어야 합니다.
UPDATE hanmo_private.data_sources
  SET rights_status='REVOKED', rights_checked_at=NULL
  WHERE source_id='ci-source-b';
DO $check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM hanmo_private.data_snapshots
    WHERE snapshot_id='ci-never-published' AND review_state='REVOKED'
  ) OR NOT EXISTS (
    SELECT 1 FROM hanmo_private.release_audit
    WHERE snapshot_id='ci-never-published' AND action='REVOKE'
  ) THEN
    RAISE EXCEPTION '미공개 후보 권리 철회 이력이 누락됐습니다';
  END IF;
END $check$;

-- 권리 재허용 후에도 이전 후보와 동일한 ID는 기존 승인만으로 재발행할 수 없습니다.
UPDATE hanmo_private.data_sources
  SET rights_status='ALLOWED', rights_checked_at=now()
  WHERE source_id='ci-source-b';

-- 상태 트리거를 테스트 DB에서만 비활성화하여 독립된 감사 이력 방어를 검증합니다.
ALTER TABLE hanmo_private.data_snapshots DISABLE TRIGGER hanmo_snapshot_revocation_guard;
UPDATE hanmo_private.data_snapshots SET review_state='READY'
WHERE snapshot_id='ci-never-published';
ALTER TABLE hanmo_private.data_snapshots ENABLE TRIGGER hanmo_snapshot_revocation_guard;

DO $check$
BEGIN
  BEGIN
    PERFORM hanmo_private.publish_snapshot('ci-never-published','ci-operator');
    RAISE EXCEPTION 'TEST FAILURE: revoked candidate was republished';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Revoked snapshot ID cannot be republished%' THEN RAISE; END IF;
  END;
END $check$;

-- 테스트 데이터·권한 변경은 커밋하지 않습니다.
ROLLBACK;
