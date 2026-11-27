/* QQ 音乐网页版选择器。只在这一处维护，页面改版时优先改这里。
 * 依据 2026-11-27 拉取的 y.qq.com SSR 与 /ryqq/js、/ryqq/css 打包文件。
 * 详见仓库根目录《选择器映射.md》。 */
(function (root) {
  root.QQMusicSelectors = {
    playerRoot: ".mod_player",
    playButton: "a.btn_big_play, .btn_big_play",
    playingClass: "btn_big_play--pause",
    playLabel: ".icon_txt",
    prevButton: "a.btn_big_prev, .btn_big_prev",
    nextButton: "a.btn_big_next, .btn_big_next",
    info: ".player_music__info",
    titleLink: ".player_music__info > a",
    titleFallback: ".song_info__name a",
    artist: ".player_music__info .playlist__author",
    artistFallback: ".song_info__singer .playlist__author, .song_info__singer a",
    album: ".song_info__album a",
    time: ".player_music__time",
    progressBar: ".player_music .player_progress",
    cover: "img.song_info__pic, .song_info__pic img, .song_info__cover img",
    coverBackground: ".bg_player",
    queueList: ".mod_player .songlist__list",
    pageList: ".mod_songlist .songlist__list, .songlist__list",
    track: ".songlist__item",
    trackTitle: ".songlist__songname_txt a[title], .songlist__songname_txt a, .songlist__songname_txt",
    trackArtist: ".songlist__artist .playlist__author, .songlist__artist a",
    trackArtistBox: ".songlist__artist",
    trackAlbum: ".songlist__album a, .songlist__album",
    playingTrack: ".songlist__item--playing",
    playingTitle: ".songlist__item--playing .songlist__songname_txt a[title], .songlist__item--playing .songlist__songname_txt",
    playingArtist: ".songlist__item--playing .songlist__artist .playlist__author, .songlist__item--playing .songlist__artist a",
    playingAlbum: ".songlist__item--playing .songlist__album a, .songlist__item--playing .songlist__album",
    playingCover: ".songlist__item--playing img.songlist__pic, .songlist__item--playing .songlist__pic",
    audio: "audio",
    declutterClass: "qqm-declutter"
  };
})(typeof globalThis !== "undefined" ? globalThis : self);
