import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/dashboard",
    name: "Worship Together",
    short_name: "Worship",
    description: "팀별 콘티, 일정·배치, 악보 마크업, 실시간 라이브 큐를 함께 준비하는 예배팀 앱.",
    lang: "ko",
    dir: "ltr",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    background_color: "#FFFFFF",
    theme_color: "#FFFFFF",
    orientation: "any",
    categories: ["music", "productivity", "lifestyle"],
    prefer_related_applications: false,
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "이번 주 콘티",
        short_name: "콘티·악보",
        description: "이번 주 예배 곡 순서와 송폼 확인",
        url: "/dashboard/songs",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "일정 · 배치",
        short_name: "일정·요청",
        description: "예배·연습 일정 응답과 팀 공지",
        url: "/dashboard/planning",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "악보 준비",
        short_name: "악보",
        description: "악보 필기, 송폼 마크업 및 팀 공유",
        url: "/dashboard/songs/sheet",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "팀 · 초대",
        short_name: "팀·초대",
        description: "팀원 명단, 역할 및 초대 관리",
        url: "/dashboard/team",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}
