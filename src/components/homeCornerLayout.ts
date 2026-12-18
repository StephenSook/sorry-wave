/**
 * The live corner's frame on home, shared by the loaded corner and the frame that holds its
 * place while the chunk loads, so nothing on the page moves when it arrives. On a phone the
 * words sit under the square in a box of fixed height; on a wide screen they sit beside it.
 */
export const HOME_CORNER_FIGURE = "flex flex-col gap-2 lg:flex-row lg:items-start lg:gap-5";
export const HOME_CORNER_SQUARE =
  "w-[min(100%,max(12rem,calc(100svh-38rem)))] shrink-0 lg:w-[min(55%,max(10rem,calc(100svh-43rem)))]";
export const HOME_CORNER_CAPTION =
  "flex min-h-28 flex-col gap-1 text-micro leading-tight text-ink-body lg:min-h-0 lg:min-w-0 lg:flex-1";
