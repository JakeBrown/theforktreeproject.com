import commonBoobiallaHero from '../assets/images/plants/common-boobialla-hero.jpg';
import goldenWattleHero from '../assets/images/plants/golden-wattle-hero.jpg';
import grassDaisyHero from '../assets/images/plants/grass-daisy-hero.jpg';
import kangarooGrassHero from '../assets/images/plants/kangaroo-grass-hero.jpg';
import longPurpleFlagHero from '../assets/images/plants/long-purple-flag-hero.jpg';
import nativeLilacHero from '../assets/images/plants/native-lilac-hero.jpg';
import narrowLeafFoxTailsHero from '../assets/images/plants/narrow-leaf-fox-tails-hero.jpg';
import riverMintHero from '../assets/images/plants/river-mint-hero.jpg';

const plantImages = {
  '/images/plants/common-boobialla-hero.jpg': commonBoobiallaHero,
  '/images/plants/golden-wattle-hero.jpg': goldenWattleHero,
  '/images/plants/grass-daisy-hero.jpg': grassDaisyHero,
  '/images/plants/kangaroo-grass-hero.jpg': kangarooGrassHero,
  '/images/plants/long-purple-flag-hero.jpg': longPurpleFlagHero,
  '/images/plants/native-lilac-hero.jpg': nativeLilacHero,
  '/images/plants/narrow-leaf-fox-tails-hero.jpg': narrowLeafFoxTailsHero,
  '/images/plants/river-mint-hero.jpg': riverMintHero,
} as const;

export function getPlantImage(src: string) {
  return plantImages[src as keyof typeof plantImages];
}
