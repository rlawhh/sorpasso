# 브라우저 기록 저장

`RunStorage`는 기존 업로드 결과 `UploadedRecord`를 IndexedDB에 보관합니다. 같은 브라우저와 사이트 주소에서 다시 열면 저장된 기록을 복원할 수 있습니다. 별도 서버나 로그인은 필요하지 않습니다.

```ts
import { RunStorage, RunStorageError } from './runStorage';

const storage = new RunStorage();

try {
  const records = await storage.listRuns(); // 최신 기록부터
  const knownIds = new Set(records.map((record) => record.id));
  // knownIds는 기존 readRecordFiles에 전달할 수 있습니다.
  await storage.saveRun(uploadedRecord);
  await storage.saveRun({
    ...uploadedRecord,
    appearance: { characterId: 'female-a', outfit: {
      top: '#e8453c', bottom: '#161616', shoes: '#ffffff',
    } },
  });
  const saved = await storage.getRun(uploadedRecord.id); // 없으면 null
  await storage.deleteRun(uploadedRecord.id);
} catch (error) {
  if (error instanceof RunStorageError) {
    // 파일 업로드/저장 UI에서 error.message를 표시합니다.
  }
}
```

- `saveRun`은 동일한 id의 기록을 갱신합니다. `appearance`를 생략하면 기존 꾸미기 정보가 유지되고, 전달하면 갱신됩니다. 선택 항목 `appearance.accessory`로 안경을 저장할 수 있습니다.
- 기존 GPS 구간·원본 시각·고도 값을 그대로 저장하므로 조회한 `segments`를 `normalizeGpx`에 전달할 수 있습니다.
- 기록은 사이트에 대한 브라우저 저장소에 남으며, 시크릿 모드 종료나 사이트 데이터 삭제 등의 영향을 받을 수 있습니다.
- `tests/run-storage.html`은 실행할 때마다 격리된 임시 데이터베이스를 사용하므로 실제 기록을 읽거나 지우지 않습니다.

## 받은 분신 파일 보관

```ts
const received = await storage.saveReceivedTwin(await file.text(), '친구 A');
// received.file은 parseTwinFile 검증을 통과한 분신 파일입니다.
const participants = await storage.listReceivedTwins();
const selected = await storage.getReceivedTwin(received.id);
// selected?.file.record를 기존 분신 재생/비교 함수로 전달합니다.
await storage.deleteReceivedTwin(received.id);
```

- `saveReceivedTwin`은 `parseTwinFile`로 검증한 뒤 보관하며, 잘못된 파일의 `TwinFileError`는 호출하는 화면에서 표시할 수 있습니다.
- 검증된 파일의 내용으로 저장 ID를 계산합니다. 동일한 내용의 파일을 다시 받으면 중복 추가 없이 표시 이름을 갱신합니다. 수신 시각은 최초 보관 시각입니다.
- 표시 이름은 브라우저 저장소의 메타데이터이며 공유하는 분신 파일에는 포함되지 않습니다. 생략하면 기존 이름을 유지하고 빈 문자열을 전달하면 이름을 지웁니다.
- 버전 1 데이터베이스는 기존 개인 기록을 보존한 채 버전 2로 업그레이드합니다. 받은 분신은 별도 object store에 저장하므로 개인 기록과 독립적으로 조회·삭제할 수 있습니다.
- `tests/received-twin-storage.html`에서 가상 분신 파일을 이용한 저장·중복·복원·삭제 및 버전 업그레이드 테스트를 실행할 수 있습니다.
