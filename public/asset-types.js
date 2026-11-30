const figures = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.pdf', '.tif', '.tiff', '.avif', '.bmp', '.eps'];
const videos = ['.mp4', '.m4v', '.mov', '.webm', '.ogv', '.mkv', '.avi', '.mpeg', '.mpg'];
export const acceptedAssets = [...figures, ...videos].join(',');

export function assetLimit(filename) {
  const extension = filename.slice(filename.lastIndexOf('.')).toLowerCase();
  if (videos.includes(extension)) return {bytes: 1_000_000_000, label: '1 GB'};
  if (figures.includes(extension)) return {bytes: 25 * 1024 * 1024, label: '25 MB'};
  throw Object.assign(new Error('Unsupported file type. Choose an image, figure, or video.'), {status: 400});
}
