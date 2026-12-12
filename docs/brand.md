# Worship Together 로고

민트색과 흰색의 두 곡선이 가운데서 만나 W를 이룹니다. 두 목소리가 함께 올라가는 모습을 담았습니다. 가운데 빛은 가로보다 세로를 조금 길게 그렸습니다.

## 파일 선택

| 용도 | 원본 | PNG |
| --- | --- | --- |
| 앱과 웹의 기본 심벌 | [SVG](../public/brand/worship-together.svg) | [1024 × 1024](../public/brand/worship-together.png) |
| 짙은 배경에 놓는 투명 심벌 | [SVG](../public/brand/worship-together-glyph.svg) | [1024 × 1024](../public/brand/worship-together-glyph.png) |
| 영문 이름을 함께 표기할 때 | [밝은 배경용](../public/brand/worship-together-lockup.svg) · [어두운 배경용](../public/brand/worship-together-lockup-dark.svg) | [1336 × 256](../public/brand/worship-together-lockup.png) |

기본색은 짙은 녹색 `#153E3B`, 민트 `#9EC7B5`, 흰색 `#FFFFFF`입니다. 심벌은 64 × 64 좌표계로 그렸고, 웹에서는 24px 이상을 권장합니다. 영문 이름은 앱의 Geist 글꼴을 바탕으로 획과 자간을 조정해 벡터로 저장했습니다. 별도 글꼴 설치 없이 사용할 수 있습니다.

## 아이콘 다시 만들기

프로젝트 의존성을 설치한 뒤 루트에서 실행합니다. Windows, macOS, Linux 모두 같은 명령을 사용합니다.

```sh
node scripts/brand-assets.mjs --check
node scripts/brand-assets.mjs
```

첫 명령은 파일을 바꾸지 않고 SVG와 배포 파일을 비교합니다. PNG 압축 방식과 가장자리의 미세한 렌더링 차이는 허용합니다. 두 번째 명령은 브랜드 PNG, 웹 아이콘과 파비콘, Android 런처, iOS 아이콘과 시작 화면, 모바일 시작 페이지의 SVG를 다시 만듭니다.

심벌을 바꾸면 기본 SVG의 세 경로를 투명 심벌과 두 영문 로고, [LogoMark](../components/brand/LogoMark.tsx), [오프라인 화면](../public/offline.html)에도 반영하세요. 기존 설치 기기에서 새 아이콘을 받으려면 [서비스 워커](../public/sw.js)의 `CACHE_VERSION`도 올립니다.

## 디자인 과정

내장 ImageGen으로 방향을 잡고 앱의 SVG 형식에 맞춰 곡선을 다시 그렸습니다. 단색 바탕 위에 세 개의 경로를 올려 크기가 달라져도 윤곽이 선명하게 유지됩니다.

<details>
<summary>시안 생성 프롬프트</summary>

```text
Design a single original, iconic app symbol for Worship Together, a Korean praise team music app. A square 1:1 centered deep forest green #153E3B rounded-square tile on a truly transparent canvas with a very narrow transparent margin. The mark is a bold custom W made of two fluid uplifted V shapes, left voice muted mint #9EC7B5, right voice pure white #FFFFFF. Draw the two V shapes like two voices lifting one another in song: smooth, generous rounded valleys and upward sweeping outer tips, a single shared central peak. Float ONE small white four-point glint perfectly centered above the middle peak, separated by a generous gap of forest green. Let the silhouette quietly suggest people raising hands in praise. The capital W silhouette must be unmistakable at only 24px. Expressive but extraordinarily simple two-dimensional flat vector design, beautifully balanced optical spacing, generous safe padding, crisp edges, precisely two solid foreground colors. No words, no additional letters, no sheet music, no literal people, no separate notes or crosses, no decorative enclosure, no gradients, no outlines, no shadows, no texture, no 3D or lighting, no mockups, no extra symbols, no grid of options. Return just the one finished symbol on transparent background.
```

</details>
