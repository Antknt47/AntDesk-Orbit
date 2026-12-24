import type { BackgroundSource } from './ports';

// Seeded random number generator for stable star positions
class SeededRandom {
  private seed: number;

  constructor(seed: number) {
    this.seed = seed;
  }

  next(): number {
    this.seed = (this.seed * 1664525 + 1013904223) % 4294967296;
    return this.seed / 4294967296;
  }
}

interface Star {
  x: number;
  y: number;
  size: number;
  brightness: number;
  color: [number, number, number];
}

export function createSkySource(seed: number = 12345): BackgroundSource {

  const stars: Star[] = [];
  let lastWidth = 0;
  let lastHeight = 0;

  // Generate stars with stable randomness
  const generateStars = (width: number, height: number) => {
    const rng = new SeededRandom(seed);
    stars.length = 0;
    
    // Target: 200-400 stars per megapixel, 30-60 prominent
    const megapixels = (width * height) / 1000000;
    const totalStars = Math.floor(300 * megapixels);
    const prominentStars = Math.floor(45 * megapixels);

    for (let i = 0; i < totalStars; i++) {
      const x = rng.next() * width;
      const y = rng.next() * height;
      
      // Most stars are tiny and dim
      const isProminent = i < prominentStars;
      const size = isProminent ? 1.2 + rng.next() * 0.8 : 0.3 + rng.next() * 0.7;
      const brightness = isProminent ? 0.6 + rng.next() * 0.4 : 0.2 + rng.next() * 0.4;
      
      // Color distribution: mostly white with slight cool bias, occasional blue-white, sparse warm ivory
      const colorRoll = rng.next();
      let color: [number, number, number];
      
      if (colorRoll < 0.7) {
        // Nearly white with slight cool bias (70%)
        color = [240 + rng.next() * 15, 245 + rng.next() * 10, 255];
      } else if (colorRoll < 0.9) {
        // Soft blue-white (20%)
        color = [200 + rng.next() * 30, 220 + rng.next() * 20, 255];
      } else {
        // Sparse warm ivory (10%)
        color = [255, 240 + rng.next() * 15, 220 + rng.next() * 20];
      }
      
      stars.push({ x, y, size, brightness, color });
    }
  };

  return {
    draw: (ctx: CanvasRenderingContext2D, _timeMs: number) => {
      const { width: w, height: h } = ctx.canvas;
      
      // Regenerate stars if canvas size changed
      if (w !== lastWidth || h !== lastHeight) {
        generateStars(w, h);
        lastWidth = w;
        lastHeight = h;
      }
      
      // Near-black, faintly cool neutral backdrop
      // Sky-only RGB median is (6,4,8), so we use a very dark cool tone
      const gradient = ctx.createLinearGradient(0, 0, 0, h);
      gradient.addColorStop(0, 'rgb(4, 3, 6)');
      gradient.addColorStop(0.5, 'rgb(5, 4, 7)');
      gradient.addColorStop(1, 'rgb(3, 2, 5)');
      
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);
      
      // Draw stars
      for (const star of stars) {
        const [r, g, b] = star.color;
        const alpha = star.brightness;
        
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
        ctx.beginPath();
        ctx.arc(star.x, star.y, star.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  };
}
