import "./globals.css";
import Providers from "./providers";

export const metadata = {
  title: "San Martín",
  description: "Plataforma administrativa San Martín",
};

export default function RootLayout({ children }) {
  return (
    <html lang="es">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
