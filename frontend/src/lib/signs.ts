/** The ground that an emoji gets when it stands for a picture. */
export const signColor = (sign: string): string => `hsl(${(sign.codePointAt(0)! * 47) % 360} 30% 86%)`;
