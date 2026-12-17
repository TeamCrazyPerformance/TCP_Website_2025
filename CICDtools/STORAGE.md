# 로그와 디스크 관리

## 보존 범위

| 대상 | 적용 규칙 |
| --- | --- |
| Compose 서비스의 표준 출력·오류 | 컨테이너마다 JSON 파일 50m, 현재 파일 포함 최대 3개 |
| Elasticsearch | 새 일별 일반 로그 14일, API error·fatal 로그 30일 후 삭제. 단일 노드용 기본 샤드 1개, 복제본 0개 |
| JVM GC 로그 | 16m 단위로 회전, filecount 4 |
| API | 정상 상태 확인 요청과 URL 쿼리 제외. 개발 환경에서만 DB_LOG_QUERIES=true로 SQL 로깅 활성화 가능 |
| 로그인 | 매일 API 컨테이너 시간 03시 15분에 만료된 refresh token 삭제 |
| 배포 실행 로그 | 배포 스크립트를 실행할 때 최종 수정 후 30일 이상 지난 execution_YYYY-MM-DD.log 정리 |
| 통합 백업 | 최근 10세트 보호. 31일 초과 또는 합계 10 GiB 초과 시 오래된 정상 형식 세트부터 정리. 보호 세트 검증 실패 시 정리 중단 |
| 미사용 업로드 | 명시적으로 적용할 때 수정한 지 7일이 지난 생성 파일만 검사. 사용자·팀·스터디 참조, 복구 가능한 행, 기본 이미지, 심볼릭 링크 보호 |
| 아티클 수집 데이터 | 명시적으로 적용할 때 90일이 지난 완료 건에서 원본 제출이 있는 중복 JSON 필드만 제거. 게시글·제출 원본·작업 이력·검토 및 재시도 건 보존. 한 번에 최대 2천 건 |

백업 예산은 `CICD_BACKUP_MAX_MB`, 새 백업을 만들 때 남겨 둘 여유 공간은
`CICD_BACKUP_RESERVE_MB`로 조절합니다. 기본값은 각각 10240, 1024 MiB입니다.
백업 전 파일 크기와 직전 백업의 두 배를 더해 예상 공간을 계산합니다. 최초 백업은 DB 크기를 별도로 확인합니다.
기존 단일 파일 백업, 임시 폴더, 다른 형식의 디렉터리는 자동 삭제하지 않습니다.

## 기존 서버에 적용

1. 실행 중인 Compose 프로젝트 이름과 DB·Elasticsearch 볼륨 이름, Git 변경 사항, 디스크 여유를 확인합니다. 배포 전 통합 백업을 만들고 `inspect_backup.sh`로 검증합니다. 통합 백업에는 Elasticsearch 데이터가 포함되지 않습니다. 로그 보관이 필요하면 별도 스냅샷을 준비합니다.
2. 운영 구성에서 기존 Filebeat를 정상 종료한 다음 `/usr/share/filebeat/data`를 보관합니다. 처음 전환할 때만 비어 있는 `filebeat-data` 볼륨으로 복사합니다. 기존 읽기 위치를 유지해야 과거 로그를 다시 보내는 일을 줄일 수 있습니다.
3. 운영은 기존 프로젝트 이름과 볼륨을 유지하며 Elasticsearch를 기동합니다. 기본 샤드가 모두 할당되어 yellow 또는 green이 된 뒤 `log-policies`가 정상 종료해야 Logstash와 Filebeat가 시작됩니다. red가 계속되면 디스크 공간·미할당 원인·대기 중 작업부터 확인합니다. 기존 데이터 스트림과 과거 인덱스는 유지합니다.
4. 새 API·파이프라인·웹 이미지를 준비하고 점검 시간에 DB, 애플리케이션, 웹, 프록시 순서로 재생성합니다. 프로덕션의 웹은 빌드된 `web/dist`를 사용합니다. 단순 재시작으로는 Docker 로그 설정이 반영되지 않습니다. 일반 `update_all.sh`는 ELK를 갱신하지 않으므로 별도로 확인합니다.
5. 운영은 `bash CICDtools/check_health.sh`, Private QA는 `bash CICDtools/PrivateQuickDeploy/private_qa.sh status`로 점검합니다. QA에서는 ELK를 실행하지 않습니다. 운영은 신규 인덱스의 문서 증가와 `_ilm/explain`, Kibana 상태도 확인합니다.
6. 실패하면 기존 이미지와 설정, 웹 번들로 되돌리고 원래 볼륨을 연결합니다. 데이터 복원이 필요한 경우에만 검증한 백업을 사용합니다. 볼륨 삭제나 Docker 로그 파일 직접 수정은 피합니다.

## 로그 수집 확인

운영 스택에서 Filebeat 8.9는 Docker API 1.44를 사용합니다. 다른 엔진에서는
`docker version`으로 서버의 지원 범위를 확인하고 `FILEBEAT_DOCKER_API_VERSION`을 지정합니다.
수집이 끊기면 Filebeat의 `filtered`와 `published` 수치를 비교하고 컨테이너 이름이 인식되는지 확인합니다.
Kibana가 503을 반환하면 Elasticsearch의 기본 샤드와 `kibana_system` 인증 상태를 함께 확인합니다.
새로 생성한 환경 파일만으로 기존 Elasticsearch 볼륨의 내부 계정 비밀번호가 바뀌지는 않습니다.
Elasticsearch 힙은 `TCP_ES_HEAP`으로 지정합니다. 기본 1 GiB이며, Filebeat는 한 번에 최대 64건을 전송합니다.
HTTP 429가 반복되면 힙 사용량과 회로 차단기 작동 횟수, 대기 중인 클러스터 작업을 점검합니다.

## 정리 작업

아래 명령은 저장소 루트에서 실행합니다. Docker를 직접 쓸 수 있으면 `export CICD_NO_SUDO=1`을 설정합니다.
기본 동작은 대상 수와 크기를 조회합니다. 두 명령은 각각 해당 환경에서만 실행합니다.

```bash
bash CICDtools/storage_maintenance.sh preview
bash CICDtools/storage_maintenance.sh --private-qa preview
```

백업을 확인한 뒤 `preview`를 `--apply`로 바꾸면 파일 정리 후 수집 데이터 정리를 수행합니다.
두 작업은 독립적이며 일부만 끝나도 재실행할 수 있습니다. MySQL에서 비워진 공간은 재사용되며 파일 크기는 즉시 줄지 않을 수 있습니다.
예약 실행은 호스트의 cron에서 관리합니다. 아래는 Docker 접근 권한이 있는 운영 계정에서 중복 실행을 막는 예시입니다.

```cron
25 4 * * * cd /srv/TCP_Website_2025 && CICD_NO_SUDO=1 flock -n "$HOME/.tcp-storage.lock" bash CICDtools/storage_maintenance.sh --apply
```

`--images`는 프로젝트의 태그 없는 이미지를 보여 줍니다. `--prune-images`는 그중 생성된 지 168시간이 지난 미사용 이미지만 정리합니다.
`--builder`는 호스트 전체 사용량을 보여 줍니다. `--prune-builder`는 다른 프로젝트와 공유하는 빌드 캐시에도 영향을 주므로 별도로 실행합니다.
미사용 168시간 필터와 `--keep-storage 2GB`를 사용합니다. 두 정리 명령 모두 DB 볼륨을 대상으로 삼지 않습니다.

[Docker 로그 회전](https://docs.docker.com/engine/logging/drivers/json-file/)과 [Elasticsearch 보존 정책](https://www.elastic.co/docs/manage-data/lifecycle/index-lifecycle-management/configure-lifecycle-policy)의 동작을 참고하세요.
