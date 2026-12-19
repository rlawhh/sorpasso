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
- 받은 분신 JSON 파일은 별도 연결 시 해당 파일 형식으로 저장하는 방향을 협의합니다.
- `tests/run-storage.html`은 실행할 때마다 격리된 임시 데이터베이스를 사용하므로 실제 기록을 읽거나 지우지 않습니다.
