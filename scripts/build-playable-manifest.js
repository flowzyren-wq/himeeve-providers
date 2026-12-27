const fs = require("fs");
const path = require("path");

const MANIFEST_PATH = path.join(__dirname, "..", "manifest.json");
const existing = fs.existsSync(MANIFEST_PATH) ? JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8")) : [];

function arch(value, display_name, type, query, priority, notes = "", supportsEpisodes = false) {
  return {
    display_name,
    value,
    version: "1.2.0",
    icon: "",
    type,
    role: "playable_stream",
    sourceType: "archive_org",
    query,
    priority,
    source: "verified_open",
    baseUrl: "https://archive.org/advancedsearch.php",
    disabled: false,
    supportsSearch: true,
    supportsEpisodes,
    supportsStream: true,
    notes,
  };
}

function nasa(value, display_name, q, priority, notes) {
  return {
    display_name,
    value,
    version: "1.2.0",
    icon: "https://images-assets.nasa.gov/image/PIA18033/PIA18033~thumb.jpg",
    type: "film",
    role: "playable_stream",
    sourceType: "nasa_video",
    query: q,
    priority,
    source: "verified_open",
    baseUrl: `https://images-api.nasa.gov/search?q=${encodeURIComponent(q)}&media_type=video&page_size=20`,
    disabled: false,
    supportsSearch: true,
    supportsEpisodes: false,
    supportsStream: true,
    notes,
  };
}

function blender(value, display_name, channel, priority, notes) {
  return {
    display_name,
    value,
    version: "1.2.0",
    icon: "https://video.blender.org/lazy-static/previews/logo.png",
    type: "anime",
    role: "playable_stream",
    sourceType: "peertube_channel",
    origin: "https://video.blender.org",
    channel,
    priority,
    source: "verified_open",
    baseUrl: `https://video.blender.org/api/v1/video-channels/${channel}/videos`,
    disabled: false,
    supportsSearch: true,
    supportsEpisodes: false,
    supportsStream: true,
    notes,
  };
}

const PLAYABLE = [
  // ===================== ANIME & ANIMASI (25 providers) =====================
  blender("blenderOpenMovies", "Blender Open Movies (HD HLS)", "blender_open_movies", 1, "CC-licensed HD/4K animated movies via adaptive HLS."),
  blender("blenderStudioChannel", "Blender Studio Shorts", "blender_studio", 2, "Blender Studio animation reels and short productions via HLS."),
  arch("archiveJapaneseAnim", "Anime Jepang Klasik (Pre-1946)", "anime", 'mediatype:movies AND year:[1915 TO 1946] AND (subject:"japanese animation" OR subject:"anime" OR title:Momotaro OR title:Namakura)', 3, "Public-domain early Japanese anime films."),
  arch("archiveClassicCartoons", "Kartun Klasik (Film Chest)", "anime", "mediatype:movies AND collection:classic_cartoons AND downloads:[5000 TO *]", 4, "Vintage public-domain cartoons."),
  arch("archiveAnimation", "Animasi & Kartun Archive", "anime", "mediatype:movies AND collection:animationandcartoons AND downloads:[5000 TO *]", 5, "Large PD animation & cartoons archive."),
  arch("archiveMoreAnimation", "Animasi Pendek (More Animation)", "anime", "mediatype:movies AND collection:more_animation AND downloads:[1000 TO *]", 6, "Curated animation shorts collection."),
  arch("archiveBettyBoop", "Betty Boop Classics", "anime", 'mediatype:movies AND collection:(classic_cartoons OR animationandcartoons) AND title:"Betty Boop" AND downloads:[500 TO *]', 7, "Fleischer Studios Betty Boop PD shorts."),
  arch("archivePopeyePd", "Popeye Classic Cartoons", "anime", 'mediatype:movies AND collection:(classic_cartoons OR animationandcartoons) AND title:Popeye AND downloads:[500 TO *]', 8, "Public-domain Popeye animated shorts."),
  arch("archiveSupermanFleischer", "Superman Fleischer (1940s)", "anime", 'mediatype:movies AND collection:(classic_cartoons OR animationandcartoons) AND title:Superman AND downloads:[500 TO *]', 9, "Classic 1940s Fleischer Superman cartoons."),
  arch("archiveMightyMouse", "Mighty Mouse Classics", "anime", 'mediatype:movies AND collection:(classic_cartoons OR animationandcartoons) AND title:"Mighty Mouse" AND downloads:[300 TO *]', 10, "Vintage Mighty Mouse cartoons."),
  arch("archiveFelixTheCat", "Felix the Cat Silents", "anime", 'mediatype:movies AND (collection:classic_cartoons OR collection:animationandcartoons OR collection:silent_films) AND title:"Felix" AND downloads:[300 TO *]', 11, "Classic Felix the Cat animated shorts."),
  arch("archiveOswaldRabbit", "Oswald the Lucky Rabbit", "anime", 'mediatype:movies AND (collection:classic_cartoons OR collection:animationandcartoons) AND title:Oswald AND downloads:[300 TO *]', 12, "Early Oswald PD animated shorts."),
  arch("archiveCasperPd", "Casper & Noveltoons PD", "anime", 'mediatype:movies AND collection:(classic_cartoons OR animationandcartoons) AND (title:Casper OR title:Noveltoons OR title:"Little Lulu") AND downloads:[300 TO *]', 13, "Public-domain Casper & Noveltoons."),
  arch("archiveFleischerSongs", "Fleischer Screen Songs", "anime", 'mediatype:movies AND collection:(classic_cartoons OR animationandcartoons) AND (title:Fleischer OR title:"Screen Song") AND downloads:[300 TO *]', 14, "Musical Fleischer animated shorts."),
  arch("archiveAnim1920s", "Animasi Klasik Era 1920-an", "anime", "mediatype:movies AND collection:(classic_cartoons OR animationandcartoons) AND year:[1920 TO 1929] AND downloads:[200 TO *]", 15, "1920s silent animation archive."),
  arch("archiveAnim1930s", "Animasi Klasik Era 1930-an", "anime", "mediatype:movies AND collection:(classic_cartoons OR animationandcartoons) AND year:[1930 TO 1939] AND downloads:[500 TO *]", 16, "1930s golden-age cartoons."),
  arch("archiveAnim1940s", "Animasi Klasik Era 1940-an", "anime", "mediatype:movies AND collection:(classic_cartoons OR animationandcartoons) AND year:[1940 TO 1949] AND downloads:[500 TO *]", 17, "1940s animated classics."),
  arch("archiveAnim1950s", "Animasi Klasik Era 1950-an", "anime", "mediatype:movies AND collection:(classic_cartoons OR animationandcartoons) AND year:[1950 TO 1959] AND downloads:[500 TO *]", 18, "1950s animated cartoons."),
  arch("archiveStopMotion", "Stop-Motion & Clay Animation", "anime", 'mediatype:movies AND (subject:"stop motion" OR title:Gumby) AND downloads:[300 TO *]', 19, "Stop-motion & classic Gumby animations."),
  arch("archiveGabbyCartoons", "Gabby & Gulliver Cartoons", "anime", 'mediatype:movies AND (title:Gabby OR title:"Gulliver") AND collection:(classic_cartoons OR animationandcartoons OR feature_films) AND downloads:[300 TO *]', 20, "Classic Gabby & Gulliver animated features."),
  arch("archivePrivateSnafu", "Kartun Sejarah (1940s)", "anime", 'mediatype:movies AND title:"Private Snafu" AND downloads:[200 TO *]', 21, "US government PD WWII animated shorts."),
  arch("archiveAnimatedFeatures", "Film Animasi Panjang (PD)", "anime", 'mediatype:movies AND (collection:feature_films OR collection:animationandcartoons) AND subject:(animation OR cartoon) AND downloads:[2000 TO *]', 22, "Animated feature films & anthologies."),
  arch("archiveAnimeHistory", "Sejarah Anime & Momotaro", "anime", 'mediatype:movies AND (title:Momotaro OR title:Katsudo OR title:Umi OR title:Issunboushi) AND downloads:[100 TO *]', 23, "Historic Japanese animation releases."),
  arch("archiveSpaceCartoons", "Animasi Sci-Fi & Space", "anime", 'mediatype:movies AND collection:(classic_cartoons OR animationandcartoons) AND subject:(space OR robot OR science) AND downloads:[200 TO *]', 24, "Sci-fi and robot animated shorts."),
  arch("archiveMusicCartoons", "Animasi Musikal Klasik", "anime", 'mediatype:movies AND collection:(classic_cartoons OR animationandcartoons) AND subject:music AND downloads:[200 TO *]', 25, "Musical classic animation shorts."),

  // ===================== FILM (60 providers) =====================
  arch("archivePublicFilm", "Film Klasik Populer", "film", "mediatype:movies AND collection:feature_films AND downloads:[100000 TO *]", 1, "Top public-domain feature films."),
  arch("archivePicfixerFilms", "Koleksi Picfixer Feature", "film", "mediatype:movies AND collection:feature_films_picfixer AND downloads:[1000 TO *]", 2, "Restored feature films collection."),
  arch("archiveFilmNoir", "Film Noir Klasik", "film", "mediatype:movies AND collection:Film_Noir AND downloads:[10000 TO *]", 3, "Classic Film Noir archive."),
  arch("archiveSciFiHorror", "Sci-Fi & Horor Klasik", "film", "mediatype:movies AND collection:SciFi_Horror AND downloads:[10000 TO *]", 4, "Public-domain Sci-Fi & Horror."),
  arch("archiveComedyFilms", "Komedi Klasik", "film", "mediatype:movies AND collection:feature_films AND subject:comedy AND downloads:[10000 TO *]", 5, "Classic PD comedy features."),
  arch("archiveDramaFilms", "Drama Klasik", "film", "mediatype:movies AND collection:feature_films AND subject:drama AND downloads:[10000 TO *]", 6, "Classic PD drama features."),
  arch("archiveActionFilms", "Aksi & Petualangan", "film", "mediatype:movies AND collection:feature_films AND subject:(action OR adventure) AND downloads:[5000 TO *]", 7, "Action & adventure classics."),
  arch("archiveMystery", "Misteri & Detektif", "film", "mediatype:movies AND collection:feature_films AND subject:mystery AND downloads:[5000 TO *]", 8, "Classic mystery & detective cinema."),
  arch("archiveThrillerFilms", "Thriller & Suspense", "film", "mediatype:movies AND collection:feature_films AND subject:(thriller OR suspense) AND downloads:[3000 TO *]", 9, "Classic suspense & thriller films."),
  arch("archiveCrimeFilms", "Film Kriminal Klasik", "film", "mediatype:movies AND collection:feature_films AND subject:crime AND downloads:[5000 TO *]", 10, "Vintage crime & gangster cinema."),
  arch("archiveWesterns", "Western Klasik", "film", "mediatype:movies AND collection:feature_films AND subject:western AND downloads:[10000 TO *]", 11, "Classic western features."),
  arch("archiveHorror", "Horor Klasik", "film", "mediatype:movies AND collection:feature_films AND subject:horror AND downloads:[10000 TO *]", 12, "Classic PD horror movies."),
  arch("archiveRomanceFilms", "Romantis Klasik", "film", "mediatype:movies AND collection:feature_films AND subject:romance AND downloads:[5000 TO *]", 13, "Classic romantic movies."),
  arch("archiveWarFilms", "Film Perang & Sejarah", "film", "mediatype:movies AND collection:feature_films AND subject:war AND downloads:[3000 TO *]", 14, "Classic war cinema."),
  arch("archiveFantasyFilms", "Fantasi Klasik", "film", "mediatype:movies AND collection:feature_films AND subject:fantasy AND downloads:[1000 TO *]", 15, "Classic fantasy cinema."),
  arch("archiveMusicalFilms", "Film Musikal Klasik", "film", "mediatype:movies AND collection:feature_films AND subject:musical AND downloads:[2000 TO *]", 16, "Classic musical movies."),
  arch("archiveDocumentaries", "Dokumenter Feature", "film", "mediatype:movies AND collection:feature_films AND subject:documentary AND downloads:[2000 TO *]", 17, "Feature-length documentaries."),
  arch("archiveSilentFilms", "Film Bisu Klasik", "film", "mediatype:movies AND collection:silent_films AND downloads:[10000 TO *]", 18, "Silent-era cinema masterpieces."),
  arch("archiveEducational", "Film Edukasi & Arsip", "film", "mediatype:movies AND collection:educationalfilms AND downloads:[2000 TO *]", 19, "Educational archive films."),
  arch("archivePrelinger", "Prelinger Archives", "film", "mediatype:movies AND collection:prelinger AND downloads:[5000 TO *]", 20, "Prelinger cultural & vintage films."),
  arch("archiveCinemaMagazines", "Majalah Sinema & Newsreel", "film", "mediatype:movies AND collection:cinemamagazines AND downloads:[500 TO *]", 21, "Cinema newsreels and magazines."),
  arch("archiveChaplin", "Charlie Chaplin Classics", "film", 'mediatype:movies AND (collection:silent_films OR collection:feature_films) AND title:"Chaplin" AND downloads:[1000 TO *]', 22, "Charlie Chaplin PD films."),
  arch("archiveBusterKeaton", "Buster Keaton Classics", "film", 'mediatype:movies AND (collection:silent_films OR collection:feature_films) AND title:"Keaton" AND downloads:[500 TO *]', 23, "Buster Keaton PD comedies."),
  arch("archiveSherlockHolmes", "Sherlock Holmes Klasik", "film", 'mediatype:movies AND collection:feature_films AND title:"Sherlock Holmes" AND downloads:[1000 TO *]', 24, "Classic Sherlock Holmes mysteries."),
  arch("archiveHitchcockPd", "Alfred Hitchcock Klasik", "film", 'mediatype:movies AND collection:feature_films AND (creator:Hitchcock OR title:Hitchcock) AND downloads:[1000 TO *]', 25, "Early public-domain Hitchcock films."),
  arch("archiveGeorgesMelies", "Georges Méliès (Sci-Fi Awal)", "film", 'mediatype:movies AND (creator:Melies OR title:Melies OR title:"Trip to the Moon") AND downloads:[500 TO *]', 26, "Pioneering sci-fi & trick films."),
  arch("archiveFrankensteinDracula", "Horor Gotik (Dracula/Frankenstein)", "film", 'mediatype:movies AND (collection:feature_films OR collection:SciFi_Horror) AND (title:Dracula OR title:Frankenstein OR title:Nosferatu) AND downloads:[1000 TO *]', 27, "Classic gothic monster movies."),
  arch("archiveZombiesClassic", "Zombie & Horror Indie PD", "film", 'mediatype:movies AND (collection:feature_films OR collection:SciFi_Horror) AND (title:"Living Dead" OR title:Zombie) AND downloads:[1000 TO *]', 28, "Classic PD zombie movies."),
  arch("archiveMartialArtsPd", "Aksi Bela Diri & Kung Fu Klasik", "film", 'mediatype:movies AND collection:feature_films AND (subject:"martial arts" OR title:"Kung Fu" OR title:Samurai) AND downloads:[500 TO *]', 29, "Classic samurai & martial arts archive."),
  arch("archiveSpyFilms", "Espionage & Spy Classics", "film", 'mediatype:movies AND collection:feature_films AND (subject:spy OR subject:espionage OR title:Spy) AND downloads:[500 TO *]', 30, "Vintage spy thrillers."),
  arch("archiveGangsterFilms", "Gangster & Mafia Noir", "film", 'mediatype:movies AND (collection:Film_Noir OR collection:feature_films) AND (subject:gangster OR title:Gangster) AND downloads:[500 TO *]', 31, "Classic gangster cinema."),
  arch("archiveBiographies", "Film Biografi & Sejarah", "film", "mediatype:movies AND collection:feature_films AND (subject:biography OR subject:history) AND downloads:[1000 TO *]", 32, "Biographical & historical films."),
  arch("archiveFamilyFilms", "Film Keluarga Klasik", "film", "mediatype:movies AND collection:feature_films AND subject:family AND downloads:[1000 TO *]", 33, "Family-friendly classic films."),
  arch("archiveShortDrama", "Film Pendek & Festival", "film", 'mediatype:movies AND subject:"short film" AND downloads:[2000 TO *]', 34, "Classic short films."),
  arch("archiveFilm1910s", "Sinema Era 1910-an", "film", "mediatype:movies AND collection:(silent_films OR feature_films) AND year:[1910 TO 1919] AND downloads:[1000 TO *]", 35, "1910s cinema heritage."),
  arch("archiveFilm1920s", "Sinema Era 1920-an", "film", "mediatype:movies AND collection:(silent_films OR feature_films) AND year:[1920 TO 1929] AND downloads:[2000 TO *]", 36, "1920s cinema classics."),
  arch("archiveFilm1930s", "Sinema Era 1930-an", "film", "mediatype:movies AND collection:feature_films AND year:[1930 TO 1939] AND downloads:[5000 TO *]", 37, "1930s Hollywood classics."),
  arch("archiveFilm1940s", "Sinema Era 1940-an", "film", "mediatype:movies AND collection:feature_films AND year:[1940 TO 1949] AND downloads:[5000 TO *]", 38, "1940s golden-era cinema."),
  arch("archiveFilm1950s", "Sinema Era 1950-an", "film", "mediatype:movies AND collection:feature_films AND year:[1950 TO 1959] AND downloads:[5000 TO *]", 39, "1950s cinema & sci-fi boom."),
  arch("archiveFilm1960s", "Sinema Era 1960-an", "film", "mediatype:movies AND collection:feature_films AND year:[1960 TO 1969] AND downloads:[5000 TO *]", 40, "1960s classic movies."),
  arch("archiveFilm1970s", "Sinema Era 1970-an", "film", "mediatype:movies AND collection:feature_films AND year:[1970 TO 1979] AND downloads:[2000 TO *]", 41, "1970s public-domain releases."),
  arch("archiveSciFi1950s", "Sci-Fi Era 1950-an", "film", "mediatype:movies AND collection:SciFi_Horror AND year:[1950 TO 1959] AND downloads:[1000 TO *]", 42, "1950s atomic/space sci-fi films."),
  arch("archiveSciFi1960s", "Sci-Fi Era 1960-an", "film", "mediatype:movies AND collection:SciFi_Horror AND year:[1960 TO 1969] AND downloads:[1000 TO *]", 43, "1960s sci-fi & thriller archive."),
  arch("archiveClassicTv", "Serial TV Klasik", "film", "mediatype:movies AND collection:classic_tv AND downloads:[5000 TO *]", 44, "Classic television archive.", true),
  arch("archiveThreeStooges", "Three Stooges Comedy", "film", 'mediatype:movies AND title:"Three Stooges" AND downloads:[500 TO *]', 45, "Classic Three Stooges episodes.", true),
  arch("archiveBettyWhiteTv", "Sitkom Klasik TV", "film", 'mediatype:movies AND collection:classic_tv AND subject:comedy AND downloads:[500 TO *]', 46, "Classic comedy TV episodes.", true),
  arch("archiveMysteryTv", "TV Misteri Klasik", "film", "mediatype:movies AND collection:classic_tv AND subject:mystery AND downloads:[300 TO *]", 47, "Classic mystery TV episodes.", true),
  arch("archiveWesternTv", "TV Western Klasik", "film", "mediatype:movies AND collection:classic_tv AND subject:western AND downloads:[300 TO *]", 48, "Classic western TV shows.", true),
  arch("archiveAviationDocs", "Dokumenter Penerbangan", "film", "mediatype:movies AND collection:(prelinger OR educationalfilms) AND subject:(aviation OR airplane) AND downloads:[500 TO *]", 49, "Historic aviation reels."),
  arch("archiveNatureDocs", "Dokumenter Alam & Satwa", "film", "mediatype:movies AND collection:(educationalfilms OR feature_films) AND subject:(nature OR wildlife) AND downloads:[500 TO *]", 50, "Classic nature documentaries."),
  arch("archiveHistoryDocs", "Dokumenter Sejarah Dunia", "film", "mediatype:movies AND collection:(prelinger OR educationalfilms) AND subject:history AND downloads:[1000 TO *]", 51, "World history archive films."),
  arch("archiveMusicDocs", "Konser & Dokumenter Musik", "film", "mediatype:movies AND collection:feature_films AND subject:(jazz OR concert) AND downloads:[300 TO *]", 52, "Vintage music & jazz films."),
  arch("archiveEphemera", "Ephemeral Films Archive", "film", "mediatype:movies AND collection:ephemera AND downloads:[1000 TO *]", 53, "Vintage ephemeral cinema."),
  arch("archiveItalianClassic", "Sinema Klasik Eropa", "film", "mediatype:movies AND collection:feature_films AND (subject:italian OR subject:french OR subject:german) AND downloads:[500 TO *]", 54, "Classic European cinema."),
  nasa("nasaVideoApi", "NASA Earth & Space HD", "earth space", 55, "NASA public-domain Earth & Space HD MP4 reels."),
  nasa("nasaApolloVideo", "NASA Apollo Moon Missions", "apollo moon", 56, "Apollo mission documentaries & lunar reels."),
  nasa("nasaMarsVideo", "NASA Mars Exploration", "mars rover", 57, "Mars rover & red planet HD MP4 videos."),
  nasa("nasaWebbVideo", "NASA James Webb Telescope", "james webb", 58, "JWST deep-space visualizations in HD MP4."),
  nasa("nasaHubbleVideo", "NASA Hubble Deep Space", "hubble galaxy", 59, "Hubble galaxy & nebula HD MP4 videos."),
  nasa("nasaIssVideo", "NASA Space Station (ISS)", "international space station", 60, "ISS orbital tours & Earth views in HD MP4."),

  // ===================== TOKUSATSU, KAIJU & SERIAL SCI-FI/HERO (20 providers) =====================
  arch("archivePdKaiju", "Kaiju & Monster Klasik", "tokusatsu", "mediatype:movies AND collection:(feature_films OR SciFi_Horror) AND (title:monster OR title:shrews OR title:gila OR title:reptilicus OR title:gorgo) AND downloads:[2000 TO *]", 1, "Classic Kaiju & giant-monster movies."),
  arch("archiveSciFiSerials", "Serial Sci-Fi Era Tokusatsu", "tokusatsu", 'mediatype:movies AND (title:"Flash Gordon" OR title:"Commando Cody" OR title:"Purple Monster" OR title:"Radar Men" OR title:"Captain Video") AND downloads:[2000 TO *]', 2, "Sci-fi cliffhanger serials.", true),
  arch("archiveHeroSerials", "Serial Hero Bertopeng Klasik", "tokusatsu", 'mediatype:movies AND collection:(feature_films OR classic_tv OR SciFi_Horror) AND (title:"Green Hornet" OR title:"Captain Marvel" OR title:"Superman" OR title:"Rocketship" OR title:"Dinosaurus") AND downloads:[2000 TO *]', 3, "Classic masked-hero & sci-fi serials.", true),
  arch("archiveFlashGordon", "Flash Gordon Serials", "tokusatsu", 'mediatype:movies AND title:"Flash Gordon" AND downloads:[500 TO *]', 4, "Classic Flash Gordon sci-fi serial chapters.", true),
  arch("archiveGreenHornet", "The Green Hornet Serials", "tokusatsu", 'mediatype:movies AND title:"Green Hornet" AND downloads:[300 TO *]', 5, "1940 Green Hornet hero serials.", true),
  arch("archiveCaptainMarvel", "Adventures of Captain Marvel", "tokusatsu", 'mediatype:movies AND title:"Captain Marvel" AND downloads:[200 TO *]', 6, "1941 Captain Marvel hero serial.", true),
  arch("archiveCommandoCody", "Commando Cody / Rocket Man", "tokusatsu", 'mediatype:movies AND (title:"Commando Cody" OR title:"Radar Men") AND downloads:[200 TO *]', 7, "Jetpack hero sci-fi serials.", true),
  arch("archivePurpleMonster", "The Purple Monster Strikes", "tokusatsu", 'mediatype:movies AND title:"Purple Monster" AND downloads:[200 TO *]', 8, "1945 alien invasion serial.", true),
  arch("archiveRockyJones", "Rocky Jones, Space Ranger", "tokusatsu", 'mediatype:movies AND title:"Rocky Jones" AND downloads:[200 TO *]', 9, "1954 space ranger TV series.", true),
  arch("archiveOneStepBeyond", "One Step Beyond (Sci-Fi TV)", "tokusatsu", 'mediatype:movies AND title:"One Step Beyond" AND downloads:[200 TO *]', 10, "Classic supernatural anthology TV.", true),
  arch("archiveSpaceAcademy", "Space Academy & Sci-Fi TV", "tokusatsu", 'mediatype:movies AND collection:classic_tv AND subject:"sci-fi" AND downloads:[200 TO *]', 11, "Classic sci-fi TV episodes.", true),
  arch("archiveGiantCreatures", "Giant Creature B-Movies", "tokusatsu", 'mediatype:movies AND collection:SciFi_Horror AND (title:giant OR title:dinosaur OR title:creature OR title:blob) AND downloads:[500 TO *]', 12, "Classic giant-creature cinema."),
  arch("archiveAlienInvasion", "Alien & UFO Sci-Fi Klasik", "tokusatsu", 'mediatype:movies AND collection:SciFi_Horror AND (title:alien OR title:martian OR title:saucer OR title:invaders) AND downloads:[500 TO *]', 13, "Vintage alien invasion sci-fi."),
  arch("archiveRobotMovies", "Robot & Cyborg Klasik", "tokusatsu", 'mediatype:movies AND collection:(SciFi_Horror OR feature_films) AND (title:robot OR title:atomic OR title:brain) AND downloads:[500 TO *]', 14, "Classic robot & atomic sci-fi."),
  arch("archiveZorroSerials", "Zorro Masked Hero Serials", "tokusatsu", 'mediatype:movies AND title:Zorro AND downloads:[500 TO *]', 15, "Classic masked swordsman hero serials.", true),
  arch("archiveDickTracy", "Dick Tracy Serials", "tokusatsu", 'mediatype:movies AND title:"Dick Tracy" AND downloads:[300 TO *]', 16, "Classic detective hero serials.", true),
  arch("archiveTarzanPd", "Tarzan Adventure Classics", "tokusatsu", 'mediatype:movies AND collection:feature_films AND title:Tarzan AND downloads:[500 TO *]', 17, "Classic PD Tarzan adventures."),
  arch("archiveLoneRanger", "The Lone Ranger Classic TV", "tokusatsu", 'mediatype:movies AND title:"Lone Ranger" AND downloads:[300 TO *]', 18, "Classic masked western hero TV.", true),
  arch("archiveSerialCliffhangers", "Serial Cliffhanger Archive", "tokusatsu", "mediatype:movies AND subject:serial AND downloads:[500 TO *]", 19, "Classic action chapter serials.", true),
  arch("archiveSpaceExploration", "Misi Luar Angkasa Retro", "tokusatsu", 'mediatype:movies AND collection:SciFi_Horror AND (title:moon OR title:mars OR title:rocket OR title:space) AND downloads:[500 TO *]', 20, "Retro space adventure movies."),
];

const playableValues = new Set(PLAYABLE.map((p) => p.value));
const archived = existing
  .filter((e) => !playableValues.has(e.value) && e.role !== "playable_stream")
  .map((e) => ({
    ...e,
    disabled: true,
    supportsStream: false,
    role: e.source === "legacy" ? "disabled_legacy" : "metadata_hidden",
  }));

const out = [...PLAYABLE, ...archived];
fs.writeFileSync(MANIFEST_PATH, JSON.stringify(out, null, 2) + "\n");
console.log(
  `Wrote ${PLAYABLE.length} playable candidates (anime=${PLAYABLE.filter((p) => p.type === "anime").length}, film=${PLAYABLE.filter((p) => p.type === "film").length}, tokusatsu=${PLAYABLE.filter((p) => p.type === "tokusatsu").length}), ${archived.length} hidden/disabled, total=${out.length}`
);
