# Changelog

## [1.34.0](https://github.com/mkayander/RentSwoop/compare/v1.33.0...v1.34.0) (2026-12-30)


### Features

* **catalog:** combine offline evidence and report outstanding handoff gates ([#285](https://github.com/mkayander/RentSwoop/issues/285)) ([e6c3b14](https://github.com/mkayander/RentSwoop/commit/e6c3b14b088abce4bdf1d5326e2008cf7f217e5c))
* **setup:** run one approved action through a private agent host ([#282](https://github.com/mkayander/RentSwoop/issues/282)) ([b61def8](https://github.com/mkayander/RentSwoop/commit/b61def80ac40f127b954886b1a1039e3c8159f25))


### Bug Fixes

* **handoff:** reject stale rollback checkpoint writes after restart ([#283](https://github.com/mkayander/RentSwoop/issues/283)) ([a9cb41b](https://github.com/mkayander/RentSwoop/commit/a9cb41b3cb30669b62c9a791c715d1720f710da7))

## [1.33.0](https://github.com/mkayander/RentSwoop/compare/v1.32.0...v1.33.0) (2026-12-30)


### Features

* **catalog:** inspect operator readiness and confirm uncertain edits without replay ([#275](https://github.com/mkayander/RentSwoop/issues/275)) ([7b7b0b2](https://github.com/mkayander/RentSwoop/commit/7b7b0b2f83b1c610f2ce5e71b6e3e69600fa9ddd))
* **handoff:** recheck external writer fences across paused replays ([137bd21](https://github.com/mkayander/RentSwoop/commit/137bd21c97f92a1829967b4b8755fe4e73c3cb14))
* **setup:** plan independent mail and timed fallbacks during preview ([6095133](https://github.com/mkayander/RentSwoop/commit/60951335541fb550051fcdeade1e8bf89863a60c))
* **setup:** prepare a fresh agent profile without a terminal wizard ([b561abe](https://github.com/mkayander/RentSwoop/commit/b561abe16df9fe8b2d6a22ed934c9b98997bdcba))


### Bug Fixes

* **catalog:** pin private viewer sessions and verify Housing rollback state ([cdd2f4e](https://github.com/mkayander/RentSwoop/commit/cdd2f4ea4d08c89acb6070f32f94f5a9abded206))

## [1.32.0](https://github.com/mkayander/RentSwoop/compare/v1.31.0...v1.32.0) (2026-12-30)


### Features

* **capacity:** derive hosted headroom from per-invocation evidence ([c65192f](https://github.com/mkayander/RentSwoop/commit/c65192ff7bf17a936fc594d20e49728567b8b73b))
* **capacity:** derive hosted headroom from per-invocation evidence ([4d16c2f](https://github.com/mkayander/RentSwoop/commit/4d16c2f6a575da390425cc14de98cdd133b57191))
* **catalog:** check two complete source captures before a shadow import ([#273](https://github.com/mkayander/RentSwoop/issues/273)) ([0d3c384](https://github.com/mkayander/RentSwoop/commit/0d3c3841158b588c05006dba5e7c497ae13f32bc))
* **setup:** recover a lost Notion database creation response ([4230f3f](https://github.com/mkayander/RentSwoop/commit/4230f3f4579bdb1b30d009b5dbdba0930ab3f076))
* **setup:** recover a lost Notion database creation response ([b1c407e](https://github.com/mkayander/RentSwoop/commit/b1c407edf3ffc4853474ea4ae33111671fa67317))


### Bug Fixes

* **atlas:** credit OpenStreetMap directly and publish derived data downloads ([#274](https://github.com/mkayander/RentSwoop/issues/274)) ([ea9477f](https://github.com/mkayander/RentSwoop/commit/ea9477fa3b3058529415132ac49077530dc660f6))
* **connector:** preserve the browser origin on OAuth consent ([#267](https://github.com/mkayander/RentSwoop/issues/267)) ([0f17f1a](https://github.com/mkayander/RentSwoop/commit/0f17f1aea749f4226ec6473bfc5f425bdc59c2cf))
* **setup:** hold scheduler changes on conflicting receipts and ownership ([2d2a453](https://github.com/mkayander/RentSwoop/commit/2d2a453c844557f2ff0421a3dfb9084d930f8803))
* **setup:** hold scheduler changes on conflicting receipts and ownership ([92de6cd](https://github.com/mkayander/RentSwoop/commit/92de6cd3a4f90b93aad97cd0472f4ed7b8494fea))
* **website:** guide preview corrections in the selected language ([fc0e8c4](https://github.com/mkayander/RentSwoop/commit/fc0e8c449bc8f2d6a86ef34b650a3218ad140f7b))
* **website:** guide preview corrections in the selected language ([4136dbe](https://github.com/mkayander/RentSwoop/commit/4136dbed38ee253bed8457ba275ffe355670000e))

## [1.31.0](https://github.com/mkayander/RentSwoop/compare/v1.30.1...v1.31.0) (2026-12-30)


### Features

* **atlas:** fill the visible city with level-of-detail building tiles ([#266](https://github.com/mkayander/RentSwoop/issues/266)) ([12ae78e](https://github.com/mkayander/RentSwoop/commit/12ae78e98355c057596afa48da76bc89a732b292))
* **catalog:** reconcile scoped receipts with original scheduler evidence ([680e1eb](https://github.com/mkayander/RentSwoop/commit/680e1eb7be09da302968e7179fb2416ce3505428))
* **catalog:** reconcile scoped receipts with original scheduler evidence ([43144d0](https://github.com/mkayander/RentSwoop/commit/43144d093ebe9e3b8072fabd64aca96c07b9e78a))
* **catalog:** verify private shadow reads and bound scheduled work and recovery ([#265](https://github.com/mkayander/RentSwoop/issues/265)) ([d252e6c](https://github.com/mkayander/RentSwoop/commit/d252e6c1c9d474a63b221c2e4d766189af1b342e))
* **connector:** self-host a private OAuth journal with replay-only trials ([#264](https://github.com/mkayander/RentSwoop/issues/264)) ([e171d20](https://github.com/mkayander/RentSwoop/commit/e171d20ba07c6b06d20216e533633476526c5200))
* **setup:** recover interrupted D1 creation with verified local approval ([c8547fd](https://github.com/mkayander/RentSwoop/commit/c8547fd40b72265aa545e521840351114dc37290))
* **setup:** recover interrupted D1 creation with verified local approval ([8b39a91](https://github.com/mkayander/RentSwoop/commit/8b39a9142d527f2bcd1b0a36e6ce947492a33f50))
* **website:** transfer validated rental previews between browser and agent ([7b52483](https://github.com/mkayander/RentSwoop/commit/7b5248303181ae9afa4511b293ad62fb68a9ab0f))
* **website:** transfer validated rental previews between browser and agent ([82a2b7b](https://github.com/mkayander/RentSwoop/commit/82a2b7b34675f95e7b4de3ac307ed70c650083a8))


### Bug Fixes

* **catalog:** retain actor access constraints on receipt reads ([6bdf563](https://github.com/mkayander/RentSwoop/commit/6bdf5635e8c1a379154119fcff660818191da5cc))
* **recovery:** verify catalog and ledger parity in frozen restores ([7af2b8f](https://github.com/mkayander/RentSwoop/commit/7af2b8fc91f0a5bf32adc0aebc2f934dff9bad6c))
* **recovery:** verify catalog and ledger parity in frozen restores ([cc0e273](https://github.com/mkayander/RentSwoop/commit/cc0e2734c6780ecff0c63b8c234b80f6aead1135))
* **setup:** validate attempt identity and isolate resume arguments ([d203604](https://github.com/mkayander/RentSwoop/commit/d2036040a1a11120b28c378e7ea3b79d0bd5469f))
* **website:** localize the setup preview and restore the draft language ([#244](https://github.com/mkayander/RentSwoop/issues/244)) ([89ac5e6](https://github.com/mkayander/RentSwoop/commit/89ac5e695b4be7cca02ecb6dc1485a5dc2c84b1f))

## [1.30.1](https://github.com/mkayander/RentSwoop/compare/v1.30.0...v1.30.1) (2026-12-29)


### Bug Fixes

* **connector:** retain bounded private outcomes when Sites logs go stale ([#256](https://github.com/mkayander/RentSwoop/issues/256)) ([0d534f0](https://github.com/mkayander/RentSwoop/commit/0d534f01181dd0f4bf0cdf3e242375f4f7b0e5cb))

## [1.30.0](https://github.com/mkayander/RentSwoop/compare/v1.29.1...v1.30.0) (2026-12-29)


### Features

* **atlas:** move from the regional overview to 3D streets on one map ([#253](https://github.com/mkayander/RentSwoop/issues/253)) ([6abbacd](https://github.com/mkayander/RentSwoop/commit/6abbacdfbabf6d210dffaa7e7bad0c8a4488ebec))

## [1.29.1](https://github.com/mkayander/RentSwoop/compare/v1.29.0...v1.29.1) (2026-12-29)


### Bug Fixes

* **atlas:** fill the full map width and make Metro a shared layer ([#251](https://github.com/mkayander/RentSwoop/issues/251)) ([0d0e0c2](https://github.com/mkayander/RentSwoop/commit/0d0e0c2cffed8903ecb90fc8b73b6fa745f306b5))

## [1.29.0](https://github.com/mkayander/RentSwoop/compare/v1.28.0...v1.29.0) (2026-12-29)


### Features

* **atlas:** expand the 3D map from Castelldefels to Badalona and beyond ([#249](https://github.com/mkayander/RentSwoop/issues/249)) ([91924e8](https://github.com/mkayander/RentSwoop/commit/91924e88370e33f4fa141b21f23fbb9e4beb03ac))

## [1.28.0](https://github.com/mkayander/RentSwoop/compare/v1.27.0...v1.28.0) (2026-12-29)


### Features

* **assistant:** forecast expiring review work and compare synthetic workloads ([#241](https://github.com/mkayander/RentSwoop/issues/241)) ([19cad73](https://github.com/mkayander/RentSwoop/commit/19cad736795c5b45cfa4eb860ed1218e4872ed6f))
* **assistant:** reserve household review budgets before costly checks ([6093c00](https://github.com/mkayander/RentSwoop/commit/6093c0075e3bcb49dbcedd75f51af18d9dcf5232))
* **atlas:** authorize versioned D1 enrichment with private readback ([#238](https://github.com/mkayander/RentSwoop/issues/238)) ([215daed](https://github.com/mkayander/RentSwoop/commit/215daed12567a862ae9bf4e0f722e5fcdd856610))
* **atlas:** link driving estimates to the nearest listed gym and beach ([#248](https://github.com/mkayander/RentSwoop/issues/248)) ([0bd3a66](https://github.com/mkayander/RentSwoop/commit/0bd3a662fcb5ccb7a1512119c7ce62b821afbbae))
* **atlas:** read private catalog snapshots for local reports and enrichment plans ([8fb0d9a](https://github.com/mkayander/RentSwoop/commit/8fb0d9a6880b79858ff7d5546567a988a68c5e8d))
* **catalog:** host scoped private trials and confirm operator and agent receipts ([89238ab](https://github.com/mkayander/RentSwoop/commit/89238ab8512fd3cdeadbba47030ef96abb954d54))
* **catalog:** preview and confirm scoped private operator changes ([2b6937a](https://github.com/mkayander/RentSwoop/commit/2b6937a596762784fadca11be2b55c767211370a))
* **catalog:** preview and confirm scoped private operator changes ([32e1b42](https://github.com/mkayander/RentSwoop/commit/32e1b42edffa6e5bdccd4ebc3ca015515d8f8292))
* **enrichment:** resolve more metropolitan addresses and report coverage gaps ([#246](https://github.com/mkayander/RentSwoop/issues/246)) ([d2f01ca](https://github.com/mkayander/RentSwoop/commit/d2f01caea451e2da35585a0d8f9edbc447b01a48))
* **housing:** rehearse guarded Site imports and rollback comparison ([#243](https://github.com/mkayander/RentSwoop/issues/243)) ([c8db4f8](https://github.com/mkayander/RentSwoop/commit/c8db4f8b34309568ef02125371fdb718712f5cd4))
* **journal:** reconcile independent actor evidence offline ([#242](https://github.com/mkayander/RentSwoop/issues/242)) ([bcecd13](https://github.com/mkayander/RentSwoop/commit/bcecd136b381545ba2090bd025d3321292780780))
* **recovery:** store and restore deduplicated journal segments on opt-in ([887a435](https://github.com/mkayander/RentSwoop/commit/887a435f935ff08f1de9407322b5c1d9c43d3b87))
* **recovery:** store and restore deduplicated journal segments on opt-in ([4e6efa1](https://github.com/mkayander/RentSwoop/commit/4e6efa1dc7328bc0ad00e81403047ca2a2a46eaf))
* **recovery:** verify frozen journal archives and rehearse bounded retention ([ec8462e](https://github.com/mkayander/RentSwoop/commit/ec8462ede6b72f3039df2cad8c13346b13136c2f))
* **setup:** guide private search previews and verify scheduler handoffs ([37fef84](https://github.com/mkayander/RentSwoop/commit/37fef848ddd0376cdfc771762e018973edd637b8))
* **setup:** stage scoped scheduler changes and recover confirmed outcomes ([#237](https://github.com/mkayander/RentSwoop/issues/237)) ([f5c37e7](https://github.com/mkayander/RentSwoop/commit/f5c37e7792d3b8601c4050c321ed3e26267f5ddd))
* **website:** package the reviewed setup preview as an optional skill ([b7dd5ab](https://github.com/mkayander/RentSwoop/commit/b7dd5abe075d3ca467e8cb6ec887522715f4d13d))
* **website:** package the reviewed setup preview as an optional skill ([0dd6363](https://github.com/mkayander/RentSwoop/commit/0dd636362a75e872370dbc6c74131fc1029a4a9f))
* **worker:** route isolated D1 operations and checkpoint regular scans ([c935497](https://github.com/mkayander/RentSwoop/commit/c9354977ee9073c44f3f7c704e7eadfe667c18c3))


### Bug Fixes

* **assistant:** bind review reservations to the previewed household ([dd5bc84](https://github.com/mkayander/RentSwoop/commit/dd5bc84908b0e95a01029fb44e1081503815ba83))
* **assistant:** bind review reservations to the previewed household ([2e165b8](https://github.com/mkayander/RentSwoop/commit/2e165b8cf54a556f4cdca6ea8f4cb53d8e0cd3cf))
* **atlas:** eliminate z-fighting on shared building walls and roofs ([#247](https://github.com/mkayander/RentSwoop/issues/247)) ([ef77e8a](https://github.com/mkayander/RentSwoop/commit/ef77e8a6e2cc5692f20c2b037f4f73474ac339e5))
* **atlas:** reject inconsistent rating and home mappings before analysis ([be13804](https://github.com/mkayander/RentSwoop/commit/be13804106c6f6ea2d1d276b265739005ddecfac))
* **atlas:** reject inconsistent rating and home mappings before analysis ([24d075d](https://github.com/mkayander/RentSwoop/commit/24d075d4bfe80acc7fa727e3131db5b1e44016d6))
* **catalog:** hold on conflicting schema and storage evidence ([37f6fc3](https://github.com/mkayander/RentSwoop/commit/37f6fc33683d54f85ad9dc0038b0e454e68d3b7e))
* **catalog:** hold on conflicting schema and storage evidence ([993a092](https://github.com/mkayander/RentSwoop/commit/993a092cd53f2d750e051eebdc28310cd3060e81))
* **catalog:** recheck external drain and fence stale handoffs ([dffda17](https://github.com/mkayander/RentSwoop/commit/dffda17bad9109a3414ff20503cc9176c63b2c7e))
* **handoff:** pin journal receipts through catalog transitions ([#240](https://github.com/mkayander/RentSwoop/issues/240)) ([32bc8cd](https://github.com/mkayander/RentSwoop/commit/32bc8cd269c6a4f0f0ee82a9fac7143fa0cec879))
* **recovery:** verify retained revisions and preserve ledger row order ([693d5c0](https://github.com/mkayander/RentSwoop/commit/693d5c08f4727ea6d646f4f0dccf9a8fa80953e5))


### Performance Improvements

* **worker:** bound Promising and Availability catalog reads ([#239](https://github.com/mkayander/RentSwoop/issues/239)) ([74aacf2](https://github.com/mkayander/RentSwoop/commit/74aacf29757fe175f7bc407e2c5dad6e7b6642d1))

## [1.27.0](https://github.com/mkayander/RentSwoop/compare/v1.26.0...v1.27.0) (2026-12-29)


### Features

* **atlas:** enrich listings with local routes, bathing beaches and metro maps ([#209](https://github.com/mkayander/RentSwoop/issues/209)) ([299ff30](https://github.com/mkayander/RentSwoop/commit/299ff30aaffed30d279c965c9462a66029deed66))


### Bug Fixes

* **setup:** keep direct journal ownership consistent across scheduled clients ([#208](https://github.com/mkayander/RentSwoop/issues/208)) ([7deb220](https://github.com/mkayander/RentSwoop/commit/7deb220d418bcfc61abf106fda3d9a3637ea796b)), refs [#203](https://github.com/mkayander/RentSwoop/issues/203) [#204](https://github.com/mkayander/RentSwoop/issues/204) [#205](https://github.com/mkayander/RentSwoop/issues/205)

## [1.26.0](https://github.com/mkayander/RentSwoop/compare/v1.25.1...v1.26.0) (2026-12-29)


### Features

* **worker:** authenticate private journal calls and commit direct D1 revisions ([#206](https://github.com/mkayander/RentSwoop/issues/206)) ([6b33071](https://github.com/mkayander/RentSwoop/commit/6b330716744a47b2827c48f7cbf7c94c2b3be563)), refs [#201](https://github.com/mkayander/RentSwoop/issues/201) [#202](https://github.com/mkayander/RentSwoop/issues/202) [#203](https://github.com/mkayander/RentSwoop/issues/203) [#204](https://github.com/mkayander/RentSwoop/issues/204) [#205](https://github.com/mkayander/RentSwoop/issues/205)

## [1.25.1](https://github.com/mkayander/RentSwoop/compare/v1.25.0...v1.25.1) (2026-12-28)


### Bug Fixes

* **atlas:** fetch listing covers with Worker-compatible redirect handling ([#199](https://github.com/mkayander/RentSwoop/issues/199)) ([ce5944b](https://github.com/mkayander/RentSwoop/commit/ce5944b016b85e59776a14b6361d18dca0926223))

## [1.25.0](https://github.com/mkayander/RentSwoop/compare/v1.24.0...v1.25.0) (2026-12-28)


### Features

* launch household Atlas from Telegram and compare travel areas and decision history ([#197](https://github.com/mkayander/RentSwoop/issues/197)) ([7893626](https://github.com/mkayander/RentSwoop/commit/7893626fa3a0b9aba74632bec8dd52b5a32ac147))

## [1.24.0](https://github.com/mkayander/RentSwoop/compare/v1.23.0...v1.24.0) (2026-12-28)


### Features

* guide daily rental decisions and compare journeys in Atlas ([#195](https://github.com/mkayander/RentSwoop/issues/195)) ([3195bd3](https://github.com/mkayander/RentSwoop/commit/3195bd358d2ea62dd861e2d14d988fd1b36dca3a)), refs [#183](https://github.com/mkayander/RentSwoop/issues/183) [#184](https://github.com/mkayander/RentSwoop/issues/184) [#185](https://github.com/mkayander/RentSwoop/issues/185) [#186](https://github.com/mkayander/RentSwoop/issues/186) [#187](https://github.com/mkayander/RentSwoop/issues/187) [#188](https://github.com/mkayander/RentSwoop/issues/188) [#189](https://github.com/mkayander/RentSwoop/issues/189) [#190](https://github.com/mkayander/RentSwoop/issues/190) [#191](https://github.com/mkayander/RentSwoop/issues/191) [#192](https://github.com/mkayander/RentSwoop/issues/192) [#193](https://github.com/mkayander/RentSwoop/issues/193)

## [1.23.0](https://github.com/mkayander/RentSwoop/compare/v1.22.0...v1.23.0) (2026-12-28)


### Features

* **housing:** persist intake decisions, rental changes and search quality ([#175](https://github.com/mkayander/RentSwoop/issues/175)) ([98b0484](https://github.com/mkayander/RentSwoop/commit/98b0484bf495d70d57e71531acb574336c94a5b0)), refs [#172](https://github.com/mkayander/RentSwoop/issues/172) [#173](https://github.com/mkayander/RentSwoop/issues/173) [#174](https://github.com/mkayander/RentSwoop/issues/174)
* **worker:** recover missed mail and persist operational history in D1 ([#181](https://github.com/mkayander/RentSwoop/issues/181)) ([3692d66](https://github.com/mkayander/RentSwoop/commit/3692d660750c1e1e65bb7cf08998955df942ff7c)), refs [#177](https://github.com/mkayander/RentSwoop/issues/177) [#178](https://github.com/mkayander/RentSwoop/issues/178) [#179](https://github.com/mkayander/RentSwoop/issues/179) [#180](https://github.com/mkayander/RentSwoop/issues/180)

## [1.22.0](https://github.com/mkayander/RentSwoop/compare/v1.21.0...v1.22.0) (2026-12-28)


### Features

* **housing:** check rental originals, refresh the shortlist and audit intake ([#170](https://github.com/mkayander/RentSwoop/issues/170)) ([a415d4b](https://github.com/mkayander/RentSwoop/commit/a415d4bc1c513b70059d0a125f1ddf02b466721a)), refs [#164](https://github.com/mkayander/RentSwoop/issues/164) [#165](https://github.com/mkayander/RentSwoop/issues/165) [#166](https://github.com/mkayander/RentSwoop/issues/166) [#167](https://github.com/mkayander/RentSwoop/issues/167) [#168](https://github.com/mkayander/RentSwoop/issues/168) [#169](https://github.com/mkayander/RentSwoop/issues/169)
* **intake:** archive completed Gmail rental alerts after verified sync ([#162](https://github.com/mkayander/RentSwoop/issues/162)) ([49b3ac3](https://github.com/mkayander/RentSwoop/commit/49b3ac3c8ad3856524be7fdd5e4fc5644f84d856))

## [1.21.0](https://github.com/mkayander/RentSwoop/compare/v1.20.0...v1.21.0) (2026-12-28)


### Features

* **assistant:** evaluate paired household decisions and rehearse missed homes ([#160](https://github.com/mkayander/RentSwoop/issues/160)) ([02def27](https://github.com/mkayander/RentSwoop/commit/02def273a911dba8d48ea00b26b5cb31dce1c0cc))

## [1.20.0](https://github.com/mkayander/RentSwoop/compare/v1.19.0...v1.20.0) (2026-12-27)


### Features

* **assistant:** turn review evidence into daily picks and priority checks ([#158](https://github.com/mkayander/RentSwoop/issues/158)) ([060f9ea](https://github.com/mkayander/RentSwoop/commit/060f9eaef06223f56c00bae814819f0c2a88edbe))

## [1.19.0](https://github.com/mkayander/RentSwoop/compare/v1.18.0...v1.19.0) (2026-12-25)


### Features

* **assistant:** verify rental shortlists, preserve holds and reconcile digest cards ([#137](https://github.com/mkayander/RentSwoop/issues/137)) ([0a71d39](https://github.com/mkayander/RentSwoop/commit/0a71d393eb9d68193a70f280bf352173a2057de3)), refs [#131](https://github.com/mkayander/RentSwoop/issues/131) [#132](https://github.com/mkayander/RentSwoop/issues/132) [#133](https://github.com/mkayander/RentSwoop/issues/133) [#134](https://github.com/mkayander/RentSwoop/issues/134) [#135](https://github.com/mkayander/RentSwoop/issues/135) [#136](https://github.com/mkayander/RentSwoop/issues/136) [#138](https://github.com/mkayander/RentSwoop/issues/138) [#139](https://github.com/mkayander/RentSwoop/issues/139) [#140](https://github.com/mkayander/RentSwoop/issues/140) [#141](https://github.com/mkayander/RentSwoop/issues/141) [#142](https://github.com/mkayander/RentSwoop/issues/142) [#143](https://github.com/mkayander/RentSwoop/issues/143) [#144](https://github.com/mkayander/RentSwoop/issues/144)

## [1.18.0](https://github.com/mkayander/RentSwoop/compare/v1.17.0...v1.18.0) (2026-12-24)


### Features

* prioritize apartments with usable estimated commutes ([#129](https://github.com/mkayander/RentSwoop/issues/129)) ([7485b23](https://github.com/mkayander/RentSwoop/commit/7485b23c30f61ef6b7037f8bcc6b6ef378953e67))

## [1.17.0](https://github.com/mkayander/RentSwoop/compare/v1.16.0...v1.17.0) (2026-12-24)


### Features

* inspect regular scan outcomes and tighten evidence checks ([#127](https://github.com/mkayander/RentSwoop/issues/127)) ([d57d8d2](https://github.com/mkayander/RentSwoop/commit/d57d8d2af4fa0017a5746591d9bae93ed144f640))

## [1.16.0](https://github.com/mkayander/RentSwoop/compare/v1.15.0...v1.16.0) (2026-12-23)


### Features

* audit recovery deadlines and trace regular delivery receipts ([#125](https://github.com/mkayander/RentSwoop/issues/125)) ([95ac7e8](https://github.com/mkayander/RentSwoop/commit/95ac7e8e2da7ebb86c7c1e17a3e999af9b04db71))

## [1.15.0](https://github.com/mkayander/RentSwoop/compare/v1.14.0...v1.15.0) (2026-12-23)


### Features

* verify review batches and rehearse a reversible D1 handoff ([#123](https://github.com/mkayander/RentSwoop/issues/123)) ([cdfbab5](https://github.com/mkayander/RentSwoop/commit/cdfbab5a2c1387b19b7043b0a59c41eb3623ea6c))

## [1.14.0](https://github.com/mkayander/RentSwoop/compare/v1.13.0...v1.14.0) (2026-12-23)


### Features

* add guided setup, safer alerts, portal reconciliation and a D1 migration rehearsal ([#121](https://github.com/mkayander/RentSwoop/issues/121)) ([a92ac4b](https://github.com/mkayander/RentSwoop/commit/a92ac4be3e4860840810b62c28b16f531b1fe214))

## [1.13.0](https://github.com/mkayander/RentSwoop/compare/v1.12.0...v1.13.0) (2026-12-22)


### Features

* add opt-in promising alerts, scan diagnostics and evidence workflows ([d2b9c5b](https://github.com/mkayander/RentSwoop/commit/d2b9c5b425560a59159a3933afc7b13380be0ca5)), refs [#82](https://github.com/mkayander/RentSwoop/issues/82) [#83](https://github.com/mkayander/RentSwoop/issues/83) [#84](https://github.com/mkayander/RentSwoop/issues/84) [#86](https://github.com/mkayander/RentSwoop/issues/86) [#87](https://github.com/mkayander/RentSwoop/issues/87) [#88](https://github.com/mkayander/RentSwoop/issues/88) [#89](https://github.com/mkayander/RentSwoop/issues/89) [#90](https://github.com/mkayander/RentSwoop/issues/90) [#91](https://github.com/mkayander/RentSwoop/issues/91) [#92](https://github.com/mkayander/RentSwoop/issues/92) [#93](https://github.com/mkayander/RentSwoop/issues/93) [#94](https://github.com/mkayander/RentSwoop/issues/94) [#96](https://github.com/mkayander/RentSwoop/issues/96)

## [1.12.0](https://github.com/mkayander/RentSwoop/compare/v1.11.0...v1.12.0) (2026-12-22)


### Features

* prepare verified evidence and evaluate withdrawal and discovery outcomes ([d944dab](https://github.com/mkayander/RentSwoop/commit/d944dab2fd5f7484f6ddefbf12bf056cb6e9780a))

## [1.11.0](https://github.com/mkayander/RentSwoop/compare/v1.10.0...v1.11.0) (2026-12-22)


### Features

* explain verified alert gaps and safeguard review and intake decisions ([ac79514](https://github.com/mkayander/RentSwoop/commit/ac7951406db76cb0232e56192e94d9bf303ce17a)), refs [#67](https://github.com/mkayander/RentSwoop/issues/67) [#68](https://github.com/mkayander/RentSwoop/issues/68) [#69](https://github.com/mkayander/RentSwoop/issues/69) [#70](https://github.com/mkayander/RentSwoop/issues/70) [#71](https://github.com/mkayander/RentSwoop/issues/71) [#72](https://github.com/mkayander/RentSwoop/issues/72) [#73](https://github.com/mkayander/RentSwoop/issues/73) [#74](https://github.com/mkayander/RentSwoop/issues/74) [#75](https://github.com/mkayander/RentSwoop/issues/75)

## [1.10.0](https://github.com/mkayander/RentSwoop/compare/v1.9.0...v1.10.0) (2026-12-22)


### Features

* clarify rental costs and lease risks and guide owner ratings ([dbda773](https://github.com/mkayander/RentSwoop/commit/dbda773a39de26d59d465db6701c0a134e46cec2))

## [1.9.0](https://github.com/mkayander/RentSwoop/compare/v1.8.1...v1.9.0) (2026-12-22)


### Features

* rank rentals with verification evidence and explain daily picks ([a124109](https://github.com/mkayander/RentSwoop/commit/a124109ad9cece8ed9c221ccd84ff3c571f4173b))

## [1.8.1](https://github.com/mkayander/RentSwoop/compare/v1.8.0...v1.8.1) (2026-12-21)


### Bug Fixes

* **tg-bot:** use Worker-compatible redirect handling for API requests ([3c840df](https://github.com/mkayander/RentSwoop/commit/3c840dfe000b4b6af7303b062ceb0f5f73d30118))

## [1.8.0](https://github.com/mkayander/RentSwoop/compare/v1.7.0...v1.8.0) (2026-12-21)


### Features

* add rental assistant, explainable rankings and Telegram picks ([fb08609](https://github.com/mkayander/RentSwoop/commit/fb08609eb557105707ec9ab200b5af5d3da5c676))

## [1.7.0](https://github.com/mkayander/RentSwoop/compare/v1.6.0...v1.7.0) (2026-12-21)


### Features

* show named alternative listing sources in Telegram reviews ([#57](https://github.com/mkayander/RentSwoop/issues/57)) ([91d8e87](https://github.com/mkayander/RentSwoop/commit/91d8e8781ecb33a4f8ef9ec08f33aa2b5c877c50))

## [1.6.0](https://github.com/mkayander/RentSwoop/compare/v1.5.2...v1.6.0) (2026-12-21)


### Features

* show cover photos and direct links on verification results ([#55](https://github.com/mkayander/RentSwoop/issues/55)) ([0968c56](https://github.com/mkayander/RentSwoop/commit/0968c56ff0a539b57efe4d7824e297f6db099d30))

## [1.5.2](https://github.com/mkayander/RentSwoop/compare/v1.5.1...v1.5.2) (2026-12-21)


### Bug Fixes

* highlight monthly rent and bedrooms and separate review unknowns ([#53](https://github.com/mkayander/RentSwoop/issues/53)) ([01e9ecb](https://github.com/mkayander/RentSwoop/commit/01e9ecbb7af10eaa3cdb5a635800a0a081930707))

## [1.5.1](https://github.com/mkayander/RentSwoop/compare/v1.5.0...v1.5.1) (2026-12-21)


### Bug Fixes

* make Telegram reviews and listing cards easier to scan ([#51](https://github.com/mkayander/RentSwoop/issues/51)) ([f004545](https://github.com/mkayander/RentSwoop/commit/f0045454ca485fffad49bf85bfab238cee6186c4))

## [1.5.0](https://github.com/mkayander/RentSwoop/compare/v1.4.0...v1.5.0) (2026-12-21)


### Features

* navigate Telegram reviews entirely with inline buttons ([#48](https://github.com/mkayander/RentSwoop/issues/48)) ([aaf8c55](https://github.com/mkayander/RentSwoop/commit/aaf8c55db22bb02ce1b8c2c454a9182e31293585))
* surface email evidence for unresolved rental leads ([#50](https://github.com/mkayander/RentSwoop/issues/50)) ([7102af4](https://github.com/mkayander/RentSwoop/commit/7102af46fca7be6e1b97f474a53d4154f771ea8f))

## [1.4.0](https://github.com/mkayander/RentSwoop/compare/v1.3.0...v1.4.0) (2026-12-21)


### Features

* add Telegram review commands and scheduled verification ([#46](https://github.com/mkayander/RentSwoop/issues/46)) ([391928e](https://github.com/mkayander/RentSwoop/commit/391928e0ee6bee1088aaf4f6b7330e95ba5128dd))

## [1.3.0](https://github.com/mkayander/RentSwoop/compare/v1.2.0...v1.3.0) (2026-12-21)


### Features

* audit overlapping rental blockers and recovery deadlines ([#25](https://github.com/mkayander/RentSwoop/issues/25)) ([0f88954](https://github.com/mkayander/RentSwoop/commit/0f88954ec4f58e1af1fa56f002a1f3a93e59011e)), refs [#18](https://github.com/mkayander/RentSwoop/issues/18) [#19](https://github.com/mkayander/RentSwoop/issues/19) [#20](https://github.com/mkayander/RentSwoop/issues/20) [#21](https://github.com/mkayander/RentSwoop/issues/21) [#22](https://github.com/mkayander/RentSwoop/issues/22) [#23](https://github.com/mkayander/RentSwoop/issues/23) [#24](https://github.com/mkayander/RentSwoop/issues/24) [#17](https://github.com/mkayander/RentSwoop/issues/17)

## [1.2.0](https://github.com/mkayander/RentSwoop/compare/v1.1.0...v1.2.0) (2026-12-21)


### Features

* preview Notion eligibility and explain interactive demo matches ([#15](https://github.com/mkayander/RentSwoop/issues/15)) ([6d005cf](https://github.com/mkayander/RentSwoop/commit/6d005cf5fefb38b5ab7d8f6013133ca3cd5d0421)), refs [#8](https://github.com/mkayander/RentSwoop/issues/8) [#9](https://github.com/mkayander/RentSwoop/issues/9) [#10](https://github.com/mkayander/RentSwoop/issues/10)

## [1.1.0](https://github.com/mkayander/RentSwoop/compare/v1.0.1...v1.1.0) (2026-12-20)


### Features

* explain rental matches and validate Notion setup before pairing ([#13](https://github.com/mkayander/RentSwoop/issues/13)) ([c78fe50](https://github.com/mkayander/RentSwoop/commit/c78fe504522e3b0bf07cfd8ee5f2a47df7a4e4ad)), refs [#4](https://github.com/mkayander/RentSwoop/issues/4) [#5](https://github.com/mkayander/RentSwoop/issues/5) [#6](https://github.com/mkayander/RentSwoop/issues/6) [#7](https://github.com/mkayander/RentSwoop/issues/7)

## [1.0.1](https://github.com/mkayander/RentSwoop/compare/v1.0.0...v1.0.1) (2026-12-20)


### Bug Fixes

* **release:** deploy published Worker bundles automatically through GitHub Actions ([3f74017](https://github.com/mkayander/RentSwoop/commit/3f7401701fce87130416edb84ba6f00849cbb6b7))

## 1.0.0 (2026-12-20)


### Features

* automate versioning and GitHub releases for RentSwoop ([a232487](https://github.com/mkayander/RentSwoop/commit/a2324875203fb59a9cb9d3b09710dc640bf86264))
