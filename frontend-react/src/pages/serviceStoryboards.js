const asset = (path) => `${import.meta.env.BASE_URL}images/${path}`;

export const serviceStoryboards = {
  "Housing Loan": [
    {
      image: asset("storyboards/housing-1.jpeg"),
      alt: "Housing Loan storyboard 1",
    },
    {
      image: asset("storyboards/housing-2.jpeg"),
      alt: "Housing Loan storyboard 2",
    },
     {
      image: asset("storyboards/housing-3.jpeg"),
      alt: "Housing Loan storyboard 3",
    },

  ],

  "Property Loan": [
    {
      image: asset("storyboards/property-1.jpeg"),
      alt: "Property Loan storyboard 1",
    },
    {
      image: asset("storyboards/property-2.jpeg"),
      alt: "Property Loan storyboard 2",
    },
  ],

  "Personal Loan": [
    {
      image: asset("storyboards/personal-1.jpeg"),
      alt: "Personal Loan storyboard 1",
    },
    {
      image: asset("storyboards/personal-2.jpeg"),
      alt: "Personal Loan storyboard 2",
    },
    {
      image: asset("storyboards/personal-3.jpeg"),
      alt: "Personal Loan storyboard 3",
    },
  ],

  "Business Loan – Secured": [
    {
      image: asset("storyboards/secured-1.jpeg"),
      alt: "Secured Business Loan storyboard 1",
    },
    {
      image: asset("storyboards/secured-2.jpeg"),
      alt: "Secured Business Loan storyboard 2",
    },
    {
      image: asset("storyboards/secured-3.jpeg"),
      alt: "Secured Business Loan storyboard 3",
    },
  ],

  "Business Loan – Unsecured": [
    {
      image: asset("storyboards/secured-1.jpeg"),
      alt: "Unsecured Business Loan storyboard 1",
    },
    {
      image: asset("storyboards/secured-2.jpeg"),
      alt: "Secured Business Loan storyboard 2",
    },
    {
      image: asset("storyboards/secured-3.jpeg"),
      alt: "Secured Business Loan storyboard 3",
    },
  ],
};
