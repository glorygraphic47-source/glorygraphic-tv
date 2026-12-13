export interface MatchVideo {
  videoId: string;
  title: string;
  channelId: string;
  channelTitle: string;
  state: 'live' | 'upcoming';
  startsAt: number;
  watchUrl: string;
}

export interface MatchVideoResult {
  matchId: string;
  videos: MatchVideo[];
  checkedAt: number;
  regionCode: string;
  message: string;
}
