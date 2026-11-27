/* The last customer whose refill was recorded on this screen (the owner, 16 Nov: "Edit Previous Customer"), so their page
   is one tap away after moving on to the next customer. Memory only: never stored on the device; gone on a reload. */
export interface Previous { id: string; name: string }
let last: Previous | null = null;
export const rememberPrevious = (p: Previous) => { last = p; };
export const previousCustomer = () => last;
