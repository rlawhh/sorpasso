# GPX 원본 읽기

`parseGpx(xml: string): ParsedGpx`는 브라우저에서 실행하는 GPX 입력 모듈입니다.
실패 시 `GpxParseError`의 `code`와 한국어 `message`로 원인을 전달합니다.

```ts
import { GpxParseError, parseGpx } from './gpx';

try {
  const result = parseGpx(await file.text()); // file은 호출부가 선택한 File
  // result.tracks[0].segments[0]: 첫 트랙의 첫 구간
} catch (error) {
  if (error instanceof GpxParseError) {
    // 화면에서는 error.code와 error.message만 사용하고 원본 GPS는 로그에 남기지 않습니다.
  }
}
```

## 출력과 처리 기준

- `tracks`를 분리해서 반환합니다. 여러 활동을 하나로 합치지 않습니다.
- 각 트랙의 `segments`는 원본 `<trkseg>` 경계를 유지합니다. 비어 있는 구간은 제외합니다.
- `lat`, `lng`는 WGS84 도 단위, `timestampMs`는 UTC Unix 밀리초,
  `elevationMeters`는 m 또는 누락 시 `null`입니다. 원본 시간대 표기는 UTC 시각으로 변환됩니다.
- GPX 1.0·1.1의 트랙을 읽습니다. 기본·접두어 네임스페이스 및 네임스페이스 없는 GPX를 지원합니다.
- 위도는 -90 이상 90 이하, 경도는 GPX 명세에 따라 -180 이상 180 미만입니다.
- 모든 기록 지점에 좌표와 시간대가 있는 시각이 필요합니다. 고도는 선택 값입니다.
- 같은 구간 안에서 밀리초 기준으로 시각이 연속 중복되면 첫 지점만 보존합니다.
  Apple 건강을 포함한 모든 GPX에 동일하게 적용하며 중복 지점도 필수 값과 고도를 검증합니다.
- 시각 역전이나 서로 다른 구간 경계의 시각 중복은 오류로 반환합니다. 지점을 정렬하지 않습니다.
  처리 후 같은 트랙의 시각은 엄격히 증가합니다.
- 단일 지점 구간도 보존합니다. 재생 가능 여부·구간 선택은 후속 모듈에서 판단합니다.
- 고도 누락을 0으로 채우거나 GPS를 보정하지 않습니다. 보간·거리·속도·정지 계산도 하지 않습니다.
- GPX는 파일 확장자가 아닌 XML 내용으로 검증합니다. 경로(`<rte>`)·경유지만 있는 파일은 지원하지 않습니다.
- DTD는 지원하지 않습니다. 전체 XSD 검증기는 아니며 기록에 필요한 구조·값만 검사합니다.
- 런타임 타입은 `src/parse/gpx.ts`의 GPX 입력 전용입니다. `src/types.ts`의 합의된 공통 계약이 아닙니다.

## 가상 샘플과 검사

`public/samples/synthetic-run-a.gpx`와 `synthetic-run-b.gpx`는 같은 가상 경로에
서로 다른 시각을 붙인 테스트 입력입니다. 실제 개인 기록이 아니며 육지의 러닝 코스도 아닙니다.
이 파일은 아직 1초 간격 `lng`·`lat`·`speed` 배열이 아닙니다.

`npm run dev` 실행 후 `/tests/gpx.html`을 열면 브라우저의 실제 DOMParser로
정상·오류·누락·구간 경계 테스트를 실행합니다. 마지막 줄의 `FAILED 0`을 확인합니다.
이 테스트 페이지는 프로덕션 빌드의 진입점이 아닙니다.

## 다음 합의

1초 보간 간격·허용 공백·정지 판정·거리 기준과 공통 함수 입출력을 고강혁과 합의한 후,
이 입력 데이터를 공통 기록과 분신 입력으로 변환합니다. 현재 화면·분신에는 연결하지 않습니다.
