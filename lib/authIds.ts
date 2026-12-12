/** 개발 환경에서만 쓰는 이름 로그인 (여러 사람 시험용). 운영 환경에서는 절대 켜지지 않습니다. 클라이언트에서도 읽는 상수라 따로 둡니다. */
export const DEV_PROVIDER_ID = "dev";

/** PC와 USB로 연결한 기기가 공유하는 이 서버 전용 계정입니다. */
export const LOCAL_PROVIDER_ID = "local";
export const LOCAL_LOGIN_ID = "[a-zA-Z0-9_]{3,32}";
export const LOCAL_PASSWORD_MIN = 12;
export const LOCAL_PASSWORD_MAX = 128;
